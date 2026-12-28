import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { parse } from 'yaml';
import type { RevisionFeedback } from '../../../direction/src/index.js';
import type { ActivityOutcome } from '../../../workflow/src/index.js';
import {
  ForeignHandoffScenario,
  answer,
  diagnostic,
  plan,
  question,
  requester,
  supplier,
} from '../fixtures/foreign-handoff.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('the actual steward correction request explicitly sequences accepted unfinished foreign work', async (t) => {
  const scenario = new ForeignHandoffScenario(t);
  assert.equal((await scenario.run()).kind, 'repair');
  scenario.mode = 'acknowledge';
  await scenario.run();
  const assignment = renderedAssignment(scenario);
  assert(scenario.requests.at(-1)!.request.options.tools.some(({ name }) => name === 'shell'));
  assert.partialDeepStrictEqual(assignment.correction, { required: 'pass' });
  assert(!Object.hasOwn(assignment, 'instructions'));
  assert.match(
    scenario.requests.at(-1)!.request.input,
    /needed change to a public contract owned by another\s+component/,
  );
});

test('accepted foreign handoff retains the owned checkpoint and consumes the complete supplier result', async (t) => {
  const scenario = new ForeignHandoffScenario(t);
  assert.equal((await scenario.run()).kind, 'repair');
  scenario.mode = 'handoff';
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'supplier');
  assert(outcome.kind === 'supplier');
  assert.equal(outcome.owner, supplier.owner);
  assert.equal(outcome.milestone, supplier.id);
  assert.equal(outcome.reason, `Required npm test needs ${supplier.criteria[0]!.id}`);
  assert.equal(outcome.question, question);
  assert.deepEqual(scenario.task.history().findLast((event) => 'plan' in event)?.plan, plan);
  scenario.assertRetained();
  const origin = scenario.schedule(outcome);
  assert.equal(origin.failedCheck?.owner, requester.owner);
  assert.equal(origin.failedCheck?.status, 23);
  assert.equal(
    scenario.task.pendingCheck({ owner: supplier.owner, activity: 'implementation' }),
    undefined,
  );
  const evidence = await scenario.supply();
  scenario.mode = 'resume';
  assert.equal((await scenario.run()).kind, 'completed');
  assertSupplierReturn(scenario, evidence);
  scenario.assertRetained();
});

test('a newly scheduled supplier keeps one originating request through local repair and caller resumption', async (t) => {
  const scenario = new ForeignHandoffScenario(t, { ...plan, milestones: [requester] });
  assert.equal((await scenario.run()).kind, 'repair');
  scenario.mode = 'handoff';
  const handoff = await scenario.run();
  assert(handoff.kind === 'supplier');
  const origin = scenario.schedule(handoff);
  assert(origin.evidence.length > 0);
  const supplied = await assertSupplierRewind(t, scenario, origin);
  assert.equal((await scenario.run()).kind, 'completed');
  assert.deepEqual(renderedAssignment(scenario).supplierAnswers, [
    {
      supplier: supplier.id,
      question,
      replies: [{ step: 'implementation', answer, evidence: supplied }],
    },
  ]);
  scenario.assertRetained();
});

/** Compare the supplier request after a recorded local rewind and retain its full evidence. */
async function assertSupplierRewind(
  t: TestContext,
  scenario: ForeignHandoffScenario,
  origin: Extract<RevisionFeedback, { kind: 'supplier' }>,
) {
  const supplied = await scenario.supply();
  scenario.mode = 'review';
  const reviewed = await scenario.run(supplier, 'review');
  assert(reviewed.kind === 'repair');
  assert.equal(reviewed.activity, 'implementation');
  const repair = {
    milestone: supplier.id,
    activity: reviewed.activity,
    reason: reviewed.reason,
    evidence: reviewed.evidence,
  };
  scenario.task.record({ position: { completed: 0, activities: { [supplier.id]: 2 } }, repair });
  scenario.mode = 'resume';
  await scenario.run(supplier);
  const assignment = renderedAssignment(scenario);
  const input = scenario.requests.at(-1)!.request.input;
  t.diagnostic(`Supplier request after rewind: ${Buffer.byteLength(input)} bytes`);
  assert.deepEqual(assignment.supplierRequests, [origin]);
  assert.equal(assignment.finding, undefined);
  assert.deepEqual(assignment.localRepair, { ...repair, targetCompleted: false });
  assert.deepEqual(scenario.task.history().find((event) => 'feedback' in event)?.feedback, origin);
  for (const path of origin.evidence) assert(readFileSync(path).length > 0);
  return supplied;
}

test('acknowledging unresolved foreign failure cannot complete or bypass the unchanged-failure hold', async (t) => {
  const scenario = new ForeignHandoffScenario(t);
  const first = await scenario.run();
  assert.equal(first.kind, 'repair');
  assert(first.kind === 'repair');
  assertOriginalFailure(scenario, first);
  scenario.mode = 'acknowledge';
  const held = await scenario.run();
  assert.equal(held.kind, 'blocked');
  assert(held.kind === 'blocked');
  assert.equal(held.reason, 'Operation npm test exited 23; expected pass');
  assert.equal(held.failedCheck?.expected, 'pass');
  assert.equal(held.failedCheck?.status, 23);
  assert.equal(readFileSync(held.failedCheck!.log, 'utf8'), diagnostic);
  assert.equal(readFileSync(first.failedCheck!.log, 'utf8'), diagnostic);
  assert(held.evidence.includes(first.failedCheck!.log));
  assert(
    !scenario.task
      .history()
      .some(
        (event) =>
          'activation' in event &&
          event.activation.milestone === requester.id &&
          event.activation.outcome.kind === 'completed',
      ),
  );
  assert(!scenario.task.observations<any>().some(({ projectRequest }) => projectRequest));
  scenario.assertRetained();
});

/** Compare the complete child return and ordered affected rechecks, rejecting shallow acknowledgment. */
function assertSupplierReturn(scenario: ForeignHandoffScenario, evidence: string[]) {
  const assignment = scenario.contexts.at(-1)!.assignment as Record<string, unknown>;
  assert.deepEqual(assignment.supplierAnswers, [
    {
      supplier: supplier.id,
      question,
      replies: [{ step: 'implementation', answer, evidence }],
    },
  ]);
  assert.equal(readFileSync(evidence[0]!, 'utf8'), answer);
  assert.deepEqual(
    scenario.checks.map(({ id, status }) => [id, status]),
    [
      ['npm test', 23],
      ['npm test', 0],
    ],
  );
}

/** Preserve the original expected pass and exact failing observation through caller correction. */
function assertOriginalFailure(scenario: ForeignHandoffScenario, first: ActivityOutcome) {
  assert(first.kind === 'repair');
  assert.deepEqual(first.failedCheck, {
    id: 'npm test',
    expected: 'pass',
    status: 23,
    log: scenario.checks[0]!.log,
    activity: 'implementation',
  });
}

/** Read the actual serialized Task section, catching request assembly that drops caller guidance. */
function renderedAssignment(scenario: ForeignHandoffScenario): Record<string, unknown> {
  const input = scenario.requests.at(-1)!.request.input;
  const task = input.slice(input.indexOf('Goal:'), input.indexOf('\n\n## Activity'));
  return (parse(task) as { assignment: Record<string, unknown> }).assignment;
}

test('prepare a linked supplier from captured source alongside the requester without granting writes', async (t) => {
  const linked = { ...supplier, checkpointFrom: requester.id };
  const scenario = new ForeignHandoffScenario(t, { ...plan, milestones: [requester, linked] });
  await scenario.run();
  const preparations = () =>
    scenario.task
      .observations<{ supplierPreparation?: { id: string; revision: string; checks: string[] } }>()
      .flatMap((e) => e.supplierPreparation ?? []);
  const [prepared] = preparations();
  assert.equal(prepared?.id, supplier.id);
  assert.equal(prepared?.revision, scenario.task.capture.source.revision);
  assert.deepEqual(prepared?.checks, ['npm test']);
  scenario.mode = 'acknowledge';
  await scenario.run();
  assert.equal(preparations().length, 1);
});
