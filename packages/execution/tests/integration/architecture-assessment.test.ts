import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Agent } from '../../../agent/src/index.js';
import { AssessmentFixture } from '../fixtures/assessment.js';
import type { HostTask } from '../../src/index.js';
import { architectInvocation, architectBinding } from '../../../architecture/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { decodeCodexAnswer } from '../../src/codex.js';
import type { CheckResult } from '../../src/check.js';
import { ArchitectVerificationFixture, audit } from '../fixtures/architect-verification.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const signal = new AbortController().signal;

test('Architect repairs an invalid no-change citation in the same caller without Direction', async (t) => {
  const fixture = new AssessmentFixture(t);
  const inputs: unknown[] = [];
  t.mock.method(
    fixture.parent,
    'activate',
    async (...[_agent, selection, data]: Parameters<HostTask['activate']>) => {
      assert.deepEqual(selection, { component: 'architecture', activity: 'updating' });
      inputs.push(data);
      return inputs.length === 1 ? { ...fixture.noChange(), evidence: [] } : fixture.noChange();
    },
  );
  const result = await fixture.assess();
  assert.equal(result.kind, 'no-change');
  assert.equal(inputs.length, 2);
  assert.match(JSON.stringify(inputs[1]), /requires a summary and source citations/);
  assert.equal(readFileSync(join(fixture.workspace, 'contract.md'), 'utf8'), fixture.original);
  fixture.parent.cleanup();
});

test('a captured required report repairs an otherwise valid no-change reply', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;
  requireAssessmentReport(parent);
  const inputs: unknown[] = [];
  const coverage = [{ component: 'architecture', assessment: 'Compared captured contract' }];
  t.mock.method(parent, 'activate', async (_agent: Agent, _selection: unknown, data: unknown) => {
    inputs.push(data);
    const reply = fixture.noChange();
    if (inputs.length === 1) return reply;
    const findings = [
      implementationFinding(fixture, inputs.length === 2 ? 'unknown-owner' : 'architecture'),
    ];
    return { ...reply, optimization: { coverage, findings } };
  });
  assert.equal((await fixture.assess()).kind, 'no-change');
  assert.equal(inputs.length, 3);
  assert.match(JSON.stringify(inputs[1]), /requires a structured optimization report/);
  assert.match(JSON.stringify(inputs[2]), /Unknown implementation owner/);
  assert.deepEqual(recordedImplementationInputs(parent), [
    { 'fixture-implementation': { 'contract.md': textDigest(fixture.original) } },
  ]);
  parent.cleanup();
});

function requireAssessmentReport(parent: HostTask) {
  const activities = parent.capture.components.architecture!.activities;
  activities.updating = { ...activities.review!, assessmentReport: 'optimization' };
}

function recordedImplementationInputs(parent: HostTask) {
  return parent
    .observations<{ architectureOptimization?: { implementationInputs: unknown } }>()
    .flatMap(({ architectureOptimization }) =>
      architectureOptimization ? [architectureOptimization.implementationInputs] : [],
    );
}

function implementationFinding(fixture: AssessmentFixture, owner: string) {
  return {
    key: 'fixture-implementation',
    decision: 'implementation',
    components: ['architecture'],
    owner,
    reason: 'The check requires a source change',
    source: fixture.noChange().evidence,
    watchPaths: ['contract.md'],
    revisit: {
      scenario: 'Repeat the captured check',
      signal: 'Check exits after the source changes',
    },
  };
}

test('Architect retains broad coverage and exact follow-up evidence on a no-change assessment', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;
  const findings = recordedComparison(parent);
  const citation = fixture.noChange().evidence;
  const coverage = [{ component: 'architecture', assessment: 'Checked', source: citation }];
  const calls = assessOptimization(t, fixture, findings, coverage);
  assert.equal((await fixture.assess()).kind, 'no-change');
  assert.equal(calls.mock.callCount(), 2);
  const records = parent.observations<{ architectureOptimization?: unknown }>();
  assert.deepEqual(
    records
      .filter(({ architectureOptimization }) => architectureOptimization)
      .map(({ architectureOptimization }) => architectureOptimization),
    [
      {
        mode: 'general',
        revision: parent.capture.source.revision,
        componentCount: 1,
        coverage,
        findings,
      },
    ],
  );
  fixture.parent.cleanup();
});

function recordedComparison(parent: HostTask) {
  parent.note({ check: { id: 'fixture', status: 1 } });
  const first = parent.journal.timeline().at(-1)!;
  parent.note({ check: { id: 'fixture', status: 0 } });
  const second = parent.journal.timeline().at(-1)!;
  const measure = (event: typeof first, value: string) => ({
    execution: event.taskID,
    sequence: event.sequence,
    value,
  });
  return [
    {
      key: 'fixture-status',
      components: ['architecture'],
      decision: 'observe',
      reason: 'Both observations exercise the same criterion',
      comparison: {
        scenario: 'Repeat the fixture check against the captured criterion',
        measure: 'Exit status',
        baseline: measure(first, '1'),
        followUp: measure(second, '0'),
        result: 'improved',
      },
    },
  ];
}

function assessOptimization(
  t: TestContext,
  fixture: AssessmentFixture,
  findings: ReturnType<typeof recordedComparison>,
  coverage: { component: string; assessment: string }[],
) {
  const { parent } = fixture;
  let attempts = 0;
  return t.mock.method(parent, 'activate', async () => ({
    ...fixture.noChange(),
    optimization: {
      coverage,
      findings:
        ++attempts === 1
          ? [
              {
                ...findings[0],
                comparison: {
                  ...findings[0]!.comparison,
                  followUp: { ...findings[0]!.comparison.followUp, execution: 'other-execution' },
                },
              },
            ]
          : findings,
    },
  }));
}

test('pending Architect approval resumes the exact proposal without another actor call', async (t) => {
  const fixture = new AssessmentFixture(t);
  let calls = 0;
  t.mock.method(fixture.parent, 'activate', async () => {
    calls++;
    return {
      kind: 'proposal',
      purpose: 'Add an invariant',
      consequences: ['A new requirement'],
      implementation: [],
      changes: [
        { path: 'contract.md', content: fixture.original + '| SERVICE-2 | New requirement |\n' },
      ],
    };
  });
  await assert.rejects(fixture.assess(), /Architecture proposal/i);
  const pending = fixture.parent
    .observations<{ architectureProposal?: { proposal: { id: string } } }>()
    .findLast(({ architectureProposal }) => architectureProposal)?.architectureProposal;
  fixture.parent.ask = async () => 'approve';
  const result = await fixture.assess();
  assert.equal(result.kind, 'approved');
  if (result.kind === 'approved') assert.equal(result.proposal.id, pending?.proposal.id);
  assert.equal(calls, 1);
  assert.equal(readFileSync(join(fixture.workspace, 'contract.md'), 'utf8'), fixture.original);
  fixture.parent.cleanup();
});

test('Architect retains revision feedback and approves only the successor batch', async (t) => {
  const fixture = new AssessmentFixture(t);
  let rationale = 'First invariant';
  const gates: { id: string; baseline: string }[] = [];
  t.mock.method(fixture.parent, 'activate', async () => ({
    kind: 'proposal',
    purpose: rationale,
    consequences: [],
    implementation: [],
    changes: [{ path: 'contract.md', content: fixture.original + '\n' + rationale }],
  }));
  fixture.parent.ask = async (_prompt, _signal, source) => {
    if (source?.review && 'baseline' in source.review && typeof source.review.baseline === 'string')
      gates.push({ id: source.review.id, baseline: source.review.baseline });
    return undefined;
  };
  await assert.rejects(fixture.assess(), /Architecture proposal/i);
  const first = gates[0];
  assert.ok(first, 'The host should open a structured architecture review');
  rationale = 'Revised invariant';
  fixture.parent.ask = async (_prompt, _signal, source) =>
    source?.review?.id === first.id
      ? JSON.stringify({ ...first, action: 'revise', feedback: rationale })
      : 'approve';
  const result = await fixture.assess();
  assert.equal(result.kind, 'approved');
  if (result.kind === 'approved') assert.notEqual(result.proposal.id, first.id);
});

test('repeated unchanged Architect diagnostics hold durably instead of spinning', async (t) => {
  const fixture = new AssessmentFixture(t);
  let calls = 0;
  t.mock.method(fixture.parent, 'activate', async () => {
    calls++;
    return { kind: 'invalid' };
  });
  await assert.rejects(fixture.assess(), /repeated an unchanged finding/);
  assert.equal(calls, 2);
  fixture.parent.cleanup();
});

test('Architect native parse repair holds the same finding across changing transcript paths', async (t) => {
  const fixture = new AssessmentFixture(t);
  let calls = 0;
  t.mock.method(
    fixture.parent,
    'activate',
    async (...[_agent, _selection, data]: Parameters<HostTask['activate']>) => {
      calls++;
      if (calls > 2) return fixture.noChange();
      if (calls === 2) assert.match(JSON.stringify(data.assignment), /first-codex.jsonl/);
      const stdout = JSON.stringify({
        type: 'item.completed',
        item: { type: 'agent_message', text: 'not JSON' },
      });
      const log = fixture.parent.store(
        calls === 1 ? 'first-codex.jsonl' : 'second-codex.jsonl',
        stdout,
      );
      return decodeCodexAnswer(stdout, log);
    },
  );
  await assert.rejects(fixture.assess(), /repeated an unchanged finding.*second-codex.jsonl/);
  assert.equal(calls, 2);
});

test('Architect requires JSON explicitly and repairs distinct native findings without Direction', async (t) => {
  const fixture = new AssessmentFixture(t);
  let calls = 0;
  t.mock.method(
    fixture.parent,
    'activate',
    async (...[_agent, _selection, data]: Parameters<HostTask['activate']>) => {
      calls++;
      assert.match(JSON.stringify(data.assignment), /one JSON object.*fences.*YAML/);
      if (calls === 3) return fixture.noChange();
      const stdout =
        calls === 1
          ? ''
          : JSON.stringify({
              type: 'item.completed',
              item: { type: 'agent_message', text: 'not JSON' },
            });
      return decodeCodexAnswer(stdout, fixture.parent.store(`${calls}-codex.jsonl`, stdout));
    },
  );
  assert.equal((await fixture.assess()).kind, 'no-change');
  assert.equal(calls, 3);
});

for (const kind of ['proposal', 'no-change'] as const) {
  test('EX-27: Architect ' + kind + ' cannot omit a failing required check', async (t) => {
    const fixture = new ArchitectVerificationFixture(t);
    const task = await fixture.open();
    fixture.controlled(t, task, 37);
    fixture.respond(t, kind);
    await assert.rejects(
      fixture.architecture.propose(fixture.agent, task, undefined, signal),
      /node nested\/command\.mjs success|exit 37|Uncovered/,
    );
    assertFailedCaller(fixture, task);
  });

  test('EX-27: Architect ' + kind + ' checks before assessment or approval', async (t) => {
    const fixture = new ArchitectVerificationFixture(t);
    const task = await fixture.open();
    fixture.controlled(t, task, 0);
    fixture.respond(t, kind);
    task.ask = async () => {
      assert(task.observations<any>().some((event) => event.check?.id === audit));
      return 'skip';
    };
    const result = await fixture.architecture.propose(fixture.agent, task, undefined, signal);
    assert.equal(result.kind, 'no-change');
    assert(
      task.observations<any>().some((event) => event.check?.status === 0),
      'a declaration or response alone cannot establish passing verification',
    );
    assert.equal(task.capture, task.config.capture);
  });
}

test('Architect File checks before presenting an authored draft for approval', async (t) => {
  const fixture = new ArchitectVerificationFixture(t);
  const task = await fixture.open();
  fixture.controlled(t, task, 37);
  task.ask = async () => assert.fail('An unchecked draft reached the human gate');
  const revision = task.capture.source.revision;
  await assert.rejects(
    fixture.architecture.propose(fixture.agent, task, undefined, signal, {
      family: 'roles',
      id: 'assessor',
      revision,
      content: 'id: assessor\ninstructions: [Assess the proposed scope.]\n',
    }),
    /Required operation node nested\/command\.mjs success failed/,
  );
  assert(!task.observations<any>().some((event) => event.architectureProposal));
});

/** Require complete failure evidence at the accountable caller before either assessment is retained. */
function assertFailedCaller(fixture: ArchitectVerificationFixture, task: HostTask) {
  const checks = task.observations<{ check?: CheckResult }>().flatMap((event) => event.check ?? []);
  assert(checks.length > 0, 'completion must execute the omitted check');
  assert(checks.every((check) => check.id === audit && check.status === 37));
  assert.match(
    readFileSync(checks[0]!.log, 'utf8'),
    /Uncovered literal path café\nComplete diagnostic/,
  );
  assert(
    !task
      .observations<any>()
      .some((event) => event.architectureProposal || event.architectureAssessment),
  );
  assert(
    checks.some(({ log }) =>
      fixture.inputs.some((input) => JSON.stringify(input.task).includes(log)),
    ),
    'the accountable Architect must receive the actual failed check log',
  );
}

test('Architect corrects quote and watch path in the retained assessment', async (t) => {
  const fixture = new AssessmentFixture(t);
  const finding = implementationFinding(fixture, 'architecture');
  const original = {
    ...fixture.noChange(),
    optimization: {
      coverage: [{ component: 'architecture', assessment: 'checked contract' }],
      findings: [
        {
          ...finding,
          source: [{ ...finding.source[0], quote: 'inexact' }],
          watchPaths: ['packages'],
        },
      ],
    },
  };
  const attempts = mockCorrections(t, fixture, original);
  assert.equal((await fixture.assess()).kind, 'no-change');
  assert.equal(attempts(), 3);
  assert.equal(original.optimization.findings[0]!.source[0]!.quote, 'inexact');
  assert.deepEqual(recordedImplementationInputs(fixture.parent), [
    { 'fixture-implementation': { 'contract.md': textDigest(fixture.original) } },
  ]);
  fixture.parent.cleanup();
});

function mockCorrections(
  t: TestContext,
  fixture: AssessmentFixture,
  original: { summary: string; optimization: { findings: { source: { quote: string }[] }[] } },
) {
  let attempt = 0;
  t.mock.method(
    fixture.parent,
    'activate',
    async (...[, , data]: Parameters<HostTask['activate']>) => {
      if (!attempt++) return original;
      const { previousResponse } = data.assignment as { previousResponse: typeof original };
      assert.equal(previousResponse.summary, original.summary);
      const corrected = previousResponse.optimization.findings[0]!;
      const quote = fixture.noChange().evidence[0]!.quote;
      if (attempt === 2) return correction(['source', 0, 'quote'], quote);
      assert.equal(corrected.source[0]!.quote, quote);
      return correction(['watchPaths', 0], 'contract.md');
    },
  );
  return () => attempt;
}

function correction(field: (string | number)[], value: string) {
  return {
    kind: 'correction',
    replacements: [{ path: ['optimization', 'findings', 0, ...field], value }],
  };
}

test('Architect exposes no assignment template and rejects attempted Director work', async (t) => {
  const fixture = new AssessmentFixture(t);
  let calls = 0;
  t.mock.method(
    fixture.parent,
    'activate',
    async (...[, , input]: Parameters<HostTask['activate']>) => {
      const data = input.assignment as { response: { proposal: object }; responseRepair?: string };
      assert.equal('assignments' in data.response.proposal, false);
      if (!calls++)
        return {
          kind: 'proposal',
          purpose: 'Engineering',
          consequences: [],
          implementation: [],
          changes: [],
          assignments: [{ owner: 'other' }],
        };
      assert.match(data.responseRepair!, /Director/);
      return fixture.noChange();
    },
  );
  assert.equal((await fixture.assess()).kind, 'no-change');
  assert.equal(calls, 2);
  fixture.parent.cleanup();
});

test('a missing capability requires an actual gap and reaches approval without assignments', async (t) => {
  const fixture = new AssessmentFixture(t);
  const { parent } = fixture;

  const missingCapability = {
    id: 'upgrade-probe',
    need: 'Verify receipt continuity for the next activity revision',
    acceptance: 'Read the same receipt after upgrade',
  };
  let calls = 0;
  t.mock.method(parent, 'activate', async (...[, , input]: Parameters<HostTask['activate']>) => {
    const data = input.assignment as { responseRepair?: string };
    if (calls++) assert.match(data.responseRepair!, /already declared: bash/);
    return {
      kind: 'proposal',
      purpose: 'Observe upgrade continuity',
      consequences: ['Make continuity measurable'],
      changes: [],
      missingCapability: calls === 1 ? { ...missingCapability, id: 'bash' } : missingCapability,
    };
  });
  parent.ask = async () => 'approve';
  const result = await fixture.assess();
  assert(result.kind === 'approved');
  assert.equal(calls, 2);
  assert.deepEqual(result.proposal.implementation, [JSON.stringify(missingCapability)]);
  assert.equal(result.proposal.assignments, undefined);
  parent.cleanup();
});

test('ARC-20 directs feedback to its bound activity and preserves general mode on correction', async (t) => {
  const fixture = new AssessmentFixture(t);
  const task = fixture.parent;
  const binding = task.capture.project.architect!;
  Object.assign(binding, { feedbackActivity: 'focused' });
  const selected: string[] = [];
  t.mock.method(task, 'activate', async (...[, actor]: Parameters<HostTask['activate']>) => {
    selected.push(actor.activity);
    return fixture.noChange();
  });
  await fixture.architecture.propose(fixture.agent, task, 'new feedback', signal);
  assert.deepEqual(selected, ['focused']);
  const initial = architectInvocation(task, '   ');
  assert.deepEqual(initial.architect, { component: 'architecture', activity: 'updating' });
  assert.deepEqual(architectBinding(task.capture.project, 'focus'), {
    component: 'architecture',
    activity: 'focused',
  });
  task.note({ architectureExecution: { revision: task.capture.source.revision, ...initial } });
  assert.deepEqual(architectInvocation(task, 'review correction'), initial);
  await fixture.architecture.propose(fixture.agent, task, 'review correction', signal);
  assert.deepEqual(selected, ['focused', 'updating']);
});

test('ARC-20 selects only approved Architect entries and keeps the original through repair', async (t) => {
  const fixture = new AssessmentFixture(t);
  const task = fixture.parent;
  Object.assign(task.capture.project.architect!, {
    feedbackActivity: 'focused',
    selections: { survey: 'updating', revise: 'focused' },
  });
  for (const key of ['toString', '__proto__', 'implementation'])
    assert.throws(() => architectInvocation(task, undefined, key), /Unknown Architect/);
  assert.equal(architectInvocation(task, undefined, 'revise').mode, 'focused');
  const selected = architectInvocation(task, 'compare', 'survey');
  assert.deepEqual(selected, {
    selection: 'survey',
    mode: 'general',
    architect: { component: 'architecture', activity: 'updating' },
  });
  task.note({ architectureExecution: { revision: task.capture.source.revision, ...selected } });
  t.mock.method(task, 'activate', async (...[, actor]: Parameters<HostTask['activate']>) => {
    assert.equal(actor.activity, 'updating');
    return fixture.noChange();
  });
  assert.deepEqual(architectInvocation(task, 'correction'), selected);
  await fixture.architecture.propose(fixture.agent, task, 'correction', signal);
});
