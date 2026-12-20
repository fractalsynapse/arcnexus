import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture, type TaskContext } from '../../../architecture/src/index.js';
import { activities, type Milestone } from '../../../direction/src/index.js';
import { steward, type HostTask } from '../../src/index.js';
import { readToolFile } from '../../src/tool-files.js';
import { InspectionServer } from '../fixtures/inspection-server.js';
import { InspectionFixture } from '../fixtures/inspection.js';
import { StewardFixture } from '../fixtures/steward.js';
import { indexReferences } from '../fixtures/context-evidence.js';
import { compactedActivityContext } from '../../src/context-evidence.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const milestone: Milestone = {
  id: 'focused',
  owner: 'owner',
  criteria: [{ id: 'retained', description: 'Preserve evidence' }],
  steps: activities.map((activity) => ({ activity, checklist: [] })),
};

/** Exercise public Steward requests and mapped reads against a large real retained journal. */
class FocusedEvidence {
  readonly task;
  readonly originals: string[] = [];
  readonly requests: TaskContext[] = [];
  readonly indexes: string[] = [];

  /** Retain enough history to require paginated tool reads without invoking a provider. */
  constructor(t: TestContext) {
    this.task = new StewardFixture(
      t,
      mkdtempSync(join(tmpdir(), 'arcnexus-focused-evidence-')),
    ).task;
    for (let index = 0; index < 350; index++)
      this.originals.push(this.task.store('observation.log', `Actual observation ${index}`));
    this.originals.push(this.task.store('retained-evidence-not-an-index.log', 'Original incident'));
    t.after(() => this.task.close());
    t.mock.method(
      this.task,
      'activate',
      async (_agent: Agent, _selection: unknown, input: TaskContext) => {
        this.requests.push(input);
        assert.equal(input.evidence?.length, 1, 'Retained references belong in one readable index');
        assert.equal(typeof input.evidence?.[0], 'string');
        this.indexes.push(input.evidence![0] as string);
        return { kind: 'completed', edits: [], checks: [] };
      },
    );
  }

  /** Run the existing public activity without changing the accepted milestone. */
  run() {
    return steward(
      new Agent(new Architecture()),
      this.task,
      milestone,
      'implementation',
      new AbortController().signal,
    );
  }
}

function assertLookup(instructions: string) {
  assert.match(instructions, /data.*index.*execution_evidence.*reference/);
  assert.doesNotMatch(instructions, /read-file/);
}

test('Steward context bounds historical references while every original observation remains readable', async (t) => {
  const scenario = new FocusedEvidence(t);
  assert.equal((await scenario.run()).kind, 'completed');
  const input = scenario.requests[0]!;
  assert(
    Buffer.byteLength(JSON.stringify(input.evidence)) <
      Buffer.byteLength(JSON.stringify(scenario.originals)) / 10,
  );
  const index = JSON.parse(readFileSync(scenario.indexes[0]!, 'utf8'));
  assertLookup(index.instructions);
  assert.deepEqual(indexReferences(scenario.task, scenario.indexes[0]!), scenario.originals);
  assert.equal(
    readToolFile(scenario.task, scenario.originals[349]!, 0).text,
    'Actual observation 349',
  );
  assert(!Object.hasOwn(input.assignment as object, 'instructions'));
  assert.partialDeepStrictEqual(input.assignment, {
    response: { completed: { kind: 'completed' }, repair: { kind: 'repair' } },
  });
});

test('evidence indexes are immutable, reused unchanged and never recursively indexed', async (t) => {
  const scenario = new FocusedEvidence(t);
  await scenario.run();
  const before = readFileSync(scenario.indexes[0]!, 'utf8');
  await scenario.run();
  assert.equal(scenario.indexes[0], scenario.indexes[1]);
  const recent = scenario.task.store('new-observation.log', 'New actual observation');
  await scenario.run();
  assert.notEqual(scenario.indexes[0], scenario.indexes[2]);
  assert.equal(readFileSync(scenario.indexes[0]!, 'utf8'), before);
  assert.deepEqual(indexReferences(scenario.task, scenario.indexes[2]!), [
    ...scenario.originals,
    recent,
  ]);
  unlinkSync(scenario.indexes[2]!);
  await scenario.run();
  assert.notEqual(scenario.indexes[2], scenario.indexes[3]);
  assert.deepEqual(indexReferences(scenario.task, scenario.indexes[3]!), [
    ...scenario.originals,
    recent,
  ]);
});

test('current decisions stay inline while complete earlier replies remain readable in scope', async (t) => {
  const task = await new InspectionFixture(t).open(t);
  const first = { question: 'Earlier decision?', answer: 'Prior decision with exact evidence.' };
  const current = { question: 'Current decision?', answer: 'Keep this complete verbatim.' };
  const supplier = [
    { supplier: 'database-owner', replies: [{ answer: 'Verified runtime result.' }] },
  ];
  const finding = { reason: 'Original repair evidence', evidence: ['prior diagnostic'] };
  const input = {
    clarifications: [first, current],
    supplierAnswers: supplier,
    localRepair: { reason: 'Current finding', originatingFinding: finding },
  };
  const compact = compactedActivityContext(task, input) as {
    clarifications: unknown[];
    earlierClarifications: { evidence: string; instructions: string };
    supplierAnswers: { evidence: string };
    localRepair: { reason: string; originatingFinding: { evidence: string } };
  };
  assertLookup(compact.earlierClarifications.instructions);
  assert.deepEqual(compact.clarifications, [current]);
  assert.deepEqual(JSON.parse(task.readFile(compact.earlierClarifications.evidence).text), [first]);
  assert.deepEqual(JSON.parse(task.readFile(compact.supplierAnswers.evidence).text), supplier);
  assert.equal(compact.localRepair.reason, input.localRepair.reason);
  assert.deepEqual(
    JSON.parse(task.readFile(compact.localRepair.originatingFinding.evidence).text),
    finding,
  );
  assert.deepEqual(compactedActivityContext(task, input), compact);
});

test('hosted activations reference complete retained collaboration decisions once', async (t) => {
  const server = new InspectionServer();
  const fixture = new InspectionFixture(t, server.harness);
  const task = await fixture.open(t);
  const { decisions, diagnostic, evidence } = recordDecisions(task);
  const selection = { component: 'work', activity: 'testing' };
  const context = { milestone, acceptance: milestone.criteria };
  const signal = new AbortController().signal;
  await task.activate(fixture.agent, selection, context, signal);
  await task.activate(fixture.agent, selection, context, signal);

  const inputs = server.calls
    .filter(({ method }) => method === 'turn/start')
    .map(({ params }) => String(params.input[0].text));
  assert.equal(inputs.length, 2);
  assert(
    inputs.every((input) => !input.includes(evidence)),
    'historical evidence is carried by reference',
  );
  const references = task.evidence.filter((path) => path.includes('-collaboration-decisions-'));
  assert.equal(references.length, 1);
  const [reference] = references;
  assert(reference);
  assert(inputs.every((input) => input.includes('decisionEvidence: ' + reference)));
  assert.deepEqual(JSON.parse(task.readFile(reference).text), decisions);
  assert.equal(task.readFile(evidence).text, diagnostic);
  const unrelated = await new InspectionFixture(t).open(t);
  assert.throws(() => unrelated.readFile(reference), /not an admissible project path/);
});

/** Retain distinct historical decisions citing the same original diagnostic. */
function recordDecisions(task: HostTask) {
  task.listen(() => undefined);
  task.note({ confirmed: task.capture.source.revision });
  const diagnostic = 'Exact historical diagnostic\nIncluding the last line.\n';
  const evidence = task.store('prior-collaboration-diagnostic.log', diagnostic);
  const decisions = ['Review first result', 'Review second result'].map((reason) => ({
    position: { completed: 0 },
    repair: { milestone: milestone.id, activity: 'testing', reason, evidence: [evidence] },
  }));
  for (const decision of decisions) task.note(decision);
  return { decisions, diagnostic, evidence };
}
