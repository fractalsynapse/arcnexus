import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { reflect, type HostTask } from '../../src/index.js';
import { ArchitectureFixture } from '../fixtures/architecture.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('a concluded Architect activity retains one proposal after Reflection recovers', async (t) => {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  parent.note({
    nativeStarted: { component: 'architecture', activity: 'updating', activation: 'original-call' },
  });
  parent.note({
    nativeFinished: { activation: 'original-call', failure: 'Worker was unavailable' },
  });
  const sequence = parent.journal.timeline().at(-1)!.sequence;
  const calls = mockReflection(t, parent, sequence);
  const agent = new Agent(new Architecture());
  const signal = new AbortController().signal;
  await reflect(parent, agent, 'failed', signal);
  await reflect(parent, agent, 'failed', signal);
  await reflect(parent, agent, 'failed', signal);
  assert.equal(calls.mock.callCount(), 2);
  const records = parent
    .observations<{ stewardProposals?: { observations: string[] }[] }>()
    .flatMap(({ stewardProposals }) => stewardProposals ?? []);
  assert.deepEqual(
    records.map(({ observations }) => observations),
    [[{ execution: parent.taskID, sequence }]],
  );
});

test('Reflection refuses a proposal without a reproducible follow-up', async (t) => {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  parent.note({
    nativeStarted: { component: 'architecture', activity: 'updating', activation: 'assessment' },
  });
  const origin = parent.journal.timeline().at(-1)!;
  t.mock.method(parent, 'activate', async () => ({
    summary: 'Check was repeated',
    proposals: [
      {
        boundary: 'architecture/updating',
        improvement: 'Reuse checks',
        success: 'Faster runs',
        observations: [origin.sequence],
      },
    ],
  }));
  await reflect(parent, new Agent(new Architecture()), 'failed', new AbortController().signal);
  assert.ok(
    parent.observations<{ reflectionFailure?: unknown }>().some((event) => event.reflectionFailure),
  );
});

test('Architect Reflection can compare the retained assessment with prior recorded effort', async (t) => {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  const { sequence, previous } = recordComparison(t, parent);
  const call = mockComparison(t, parent, sequence, previous);
  await reflect(parent, new Agent(new Architecture()), 'planned', new AbortController().signal);
  assert.equal(call.mock.callCount(), 1);
  assert.ok(
    parent
      .observations<{ reflectionCompleted?: string }>()
      .some((event) => event.reflectionCompleted),
  );
});

test('Architect Reflection receives the exact merged change only for the approved delivery', async (t) => {
  for (const delivered of ['approved', 'unrelated']) {
    const { parent } = new ArchitectureFixture(t, false);
    bindReflection(parent);
    const { sequence, previous } = recordComparison(t, parent, true);
    parent.note({
      architectureDecision: {
        id: 'approved',
        baseline: parent.capture.source.revision,
        action: 'approve',
      },
    });
    parent.note({ architectureDelivery: delivered });
    parent.note({ reflectionOutcome: { kind: 'merged', commit: 'landed' } });
    const call = mockComparison(t, parent, sequence, previous);
    await reflect(parent, new Agent(new Architecture()), 'merged', new AbortController().signal);
    const assignment = call.mock.calls[0]!.arguments[2].assignment as {
      optimizationComparison: { current: { delivery?: { commit: string; diff: string } } };
    };
    const delivery = assignment.optimizationComparison.current.delivery;
    if (delivered === 'unrelated') assert.equal(delivery, undefined);
    else {
      assert.equal(delivery?.commit, 'landed');
      assert.match(delivery.diff, /-prior\n\+updated\n$/);
    }
  }
});

function recordComparison(t: TestContext, parent: HostTask, proposed = false) {
  const actor = {
    component: 'architecture',
    activity: 'updating',
    profile: 'gpt-sol',
    model: 'gpt-6.2-sol',
    reasoning: 'medium',
  };
  const activities = parent.capture.components.architecture!.activities;
  activities.reflection = { ...activities.review!, operations: ['project-history'] };
  parent.note({ nativeStarted: { ...actor, activation: 'assessment' } });
  const before = parent.journal.timeline().at(-1)!.sequence;
  parent.note({ nativeFinished: { activation: 'assessment', durationMs: 31 } });
  const report = {
    mode: 'general',
    revision: parent.capture.source.revision,
    componentCount: 1,
    coverage: [],
    findings: [],
  };
  parent.note(proposed ? proposedAssessment(report) : { architectureOptimization: report });
  const sequence = parent.journal.timeline().at(-1)!.sequence;
  const selection = { ...actor, revision: report.revision, before, execution: parent.taskID };
  return { sequence, previous: mockPrior(t, parent, selection) };
}

function proposedAssessment(report: { revision: string }) {
  const path = '.arc/architecture/reviewer.yaml';
  const proposal = {
    id: 'approved',
    baseline: report.revision,
    files: [{ path, before: 'prior\n', content: 'updated\n' }],
    purpose: 'Update',
    consequences: [],
    implementation: [],
  };
  return {
    architectureOptimization: { ...report, proposal: { id: proposal.id, paths: [path] } },
    architectureProposal: { proposal },
  };
}

function mockPrior(t: TestContext, parent: HostTask, expected: object) {
  const previous = {
    assessment: { execution: 'prior-assessment' },
    effort: { nativeElapsedMs: 41 },
  };
  t.mock.getter(parent.journal, 'projectHistory', () => async (action: string, input: unknown) => {
    assert.equal(action, 'comparable-assessment');
    assert.deepEqual(input, expected);
    return previous;
  });
  return previous;
}

function mockComparison(t: TestContext, parent: HostTask, sequence: string, previous: unknown) {
  return t.mock.method(
    parent,
    'activate',
    async (...[_agent, _selection, data]: Parameters<HostTask['activate']>) => {
      const comparison = (
        data.assignment as {
          optimizationComparison: {
            current: { assessment: { sequence: string }; effort: { nativeElapsedMs: number } };
            previous: unknown;
          };
        }
      ).optimizationComparison;
      assert.equal(comparison.current.effort.nativeElapsedMs, 31);
      assert.equal(comparison.current.assessment.sequence, sequence);
      assert.deepEqual(comparison.previous, previous);
      return { summary: 'Prior and current assessments compared', proposals: [] };
    },
  );
}

function bindReflection(task: HostTask) {
  const { architecture } = task.capture.components;
  assert.ok(architecture);
  task.capture = {
    ...task.capture,
    components: {
      ...task.capture.components,
      architecture: {
        ...architecture,
        activityFlow: { sequence: [], requested: [], reflection: 'reflection' },
      },
    },
  };
}

function mockReflection(t: TestContext, task: HostTask, sequence: string) {
  let attempt = 0;
  return t.mock.method(
    task,
    'activate',
    async (...[_agent, selection, data]: Parameters<HostTask['activate']>) => {
      assert.deepEqual(selection, { component: 'architecture', activity: 'reflection' });
      assert.equal(data.readOnly, true);
      if (++attempt === 1) throw new Error('Interrupted reflection');
      return {
        summary: 'Reflect on the real failure',
        proposals: [
          {
            key: 'architecture-worker-readiness',
            boundary: 'architecture/updating',
            components: ['architecture'],
            observation: 'The provider was unavailable at activation.',
            improvement: 'Document the worker readiness check.',
            success: 'The next update reports readiness before proposing changes.',
            comparison: {
              scenario: 'Start an Architect receipt without a ready worker',
              signal: 'Readiness reason before inference',
            },
            observations: [sequence],
          },
        ],
      };
    },
  );
}

test('Reflection repairs a missing citation without losing the valid comparison or repeating it', async (t) => {
  const fixture = comparisonFixture(t);
  const { parent, local, prior } = fixture;
  const { proposal, attempts } = mockRepair(t, fixture);
  const run = () =>
    reflect(parent, new Agent(new Architecture()), 'planned', new AbortController().signal);
  await run();
  await run();
  const stored = parent
    .observations<{ stewardProposals?: (typeof proposal)[] }>()
    .flatMap((x) => x.stewardProposals ?? []);
  assert.deepEqual(
    stored.map((p) => p.key),
    [proposal.key, 'citation-instructions'],
  );
  assert.deepEqual(stored[0]?.observations, [{ execution: parent.taskID, sequence: local }, prior]);
  assert.equal(attempts(), 2);
});

function comparisonFixture(t: TestContext) {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  parent.capture.components.architecture!.activities.reflection = {
    ...parent.capture.components.architecture!.activities.review!,
    operations: ['project-history'],
  };
  parent.note({
    nativeStarted: { component: 'architecture', activity: 'updating', activation: 'reviewed' },
  });
  const local = parent.journal.timeline().at(-1)!.sequence;
  const prior = { execution: 'previous', sequence: '311972' };
  const missing = { ...prior, execution: 'unknown' };
  t.mock.getter(parent.journal, 'projectHistory', () => async (action: string, input: unknown) => {
    assert.equal(action, 'observation');
    if ((input as typeof prior).execution === 'unknown')
      throw Error('Project observation is unavailable');
    assert.deepEqual(input, prior);
    return { ...prior, observation: { architectureOptimization: {} } };
  });
  return { parent, local, prior, missing };
}
function comparativeProposal(local: string, prior: { execution: string; sequence: string }) {
  return {
    key: 'targeted-retrieval',
    components: ['architecture'],
    boundary: 'architecture/reflection',
    observation: 'History retrieval was repeated',
    improvement: 'Specify direct observation lookup',
    success: 'No repeated retrieval',
    comparison: { scenario: 'Review the previous assessment', signal: 'Retried history queries' },
    observations: [local, prior],
  };
}
function mockRepair(
  t: TestContext,
  { parent, local, prior, missing }: ReturnType<typeof comparisonFixture>,
) {
  const proposal = comparativeProposal(local, prior);
  let attempts = 0;
  t.mock.method(parent, 'activate', async (...[, , data]: Parameters<HostTask['activate']>) => {
    attempts++;
    const other = { ...proposal, key: 'citation-instructions' };
    if (attempts === 1)
      return {
        summary: 'Compare',
        proposals: [proposal, { ...other, observations: [local, missing] }],
      };
    assert.match(JSON.stringify(data.assignment), /unknown\/311972/);
    return { summary: 'Corrected', proposals: [other] };
  });
  return { proposal, attempts: () => attempts };
}

test('a worker loss after retaining the reply resumes validation without another model turn', async (t) => {
  const { parent, prior, local } = comparisonFixture(t);
  const reply = {
    summary: 'Use the original observation',
    proposals: [
      {
        key: 'compare',
        components: ['architecture'],
        boundary: 'architecture/reflection',
        observation: 'Lookups repeated',
        improvement: 'Use original sequence',
        success: 'Lookup succeeds',
        comparison: { scenario: 'Review prior', signal: 'Queries' },
        observations: [local, prior],
      },
    ],
  };
  parent.note({ reflectionResponse: { activation: 'reviewed', reply } });
  const call = t.mock.method(parent, 'activate', async () => reply);
  const agent = new Agent(new Architecture());
  await reflect(parent, agent, 'planned', new AbortController().signal);
  assert.equal(call.mock.callCount(), 0);
  assert.equal(
    parent
      .observations<{ reflectionCompleted?: string }>()
      .filter((x) => x.reflectionCompleted === 'reviewed').length,
    1,
  );
});

test('Reflection retains a valid proposal when only the response summary needs correction', async (t) => {
  const fixture = comparisonFixture(t);
  const { parent } = fixture;
  const proposal = comparativeProposal(fixture.local, fixture.prior);
  parent.note({ reflectionResponse: { activation: 'reviewed', reply: { proposals: [proposal] } } });
  const correct = t.mock.method(
    parent,
    'activate',
    async (...[, , data]: Parameters<HostTask['activate']>) => {
      assert.match(JSON.stringify(data.assignment), /summary/);
      return { summary: 'Corrected', proposals: [] };
    },
  );
  await reflect(parent, new Agent(new Architecture()), 'planned', new AbortController().signal);
  assert.equal(correct.mock.callCount(), 1);
  const entries = parent.observations<{ stewardProposals?: { key: string }[] }>();
  assert.deepEqual(
    entries.flatMap((e) => e.stewardProposals?.map((p) => p.key) ?? []),
    [proposal.key],
  );
});

test('Reflection can cite a history lookup recorded during its own turn', async (t) => {
  const { parent, prior } = comparisonFixture(t);
  const call = t.mock.method(parent, 'activate', async () => {
    assert.equal(call.mock.callCount(), 0);
    parent.note({ operation: { name: 'read-execution-history', phase: 'completed' } });
    const lookup = parent.journal.timeline().at(-1)!.sequence;
    return { summary: 'History retrieval', proposals: [comparativeProposal(lookup, prior)] };
  });
  await reflect(parent, new Agent(new Architecture()), 'planned', new AbortController().signal);
  assert.equal(call.mock.callCount(), 1);
  assert.ok(
    parent.observations<{ stewardProposals?: unknown[] }>().some((x) => x.stewardProposals?.length),
  );
});

const landing = { commit: 'landed', parent: 'base', tree: 'tree', target: 'staging' };
const verified = { protectedStagingVerified: { ...landing, host: [] } };
const merged = { reflectionOutcome: { kind: 'merged', commit: landing.commit } };

async function landingReflection(t: TestContext, events: Record<string, unknown>[]) {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  parent.note({
    nativeStarted: { component: 'architecture', activity: 'updating', activation: 'origin' },
  });
  for (const event of events) parent.note(event);
  const call = t.mock.method(
    parent,
    'activate',
    async (..._args: Parameters<HostTask['activate']>) => ({
      summary: 'The change was already covered at staging commit base.',
      proposals: [],
    }),
  );
  await reflect(parent, new Agent(new Architecture()), 'merged', new AbortController().signal);
  const input = call.mock.calls[0]!.arguments[2].assignment as { verifiedLanding?: unknown };
  const record = parent
    .observations<{ reflection?: typeof input }>()
    .findLast((event) => event.reflection)?.reflection;
  assert.ok(record);
  assert.deepEqual(record.verifiedLanding, input.verifiedLanding);
  return { parent, input };
}

test('Reflection binds the verified landing separately from its parent and generated summary', async (t) => {
  const { parent, input } = await landingReflection(t, [verified, merged]);
  const proof = parent.journal
    .timeline()
    .find((event) => (event.observation as typeof verified).protectedStagingVerified)!;
  assert.deepEqual(input.verifiedLanding, {
    ...landing,
    sequence: proof.sequence,
    execution: parent.taskID,
  });
});

test('Reflection excludes missing, unrelated and out-of-order landing proof', async (t) => {
  const other = { reflectionOutcome: { kind: 'merged', commit: 'other' } };
  for (const events of [[merged], [verified], [verified, other], [merged, verified]]) {
    const { input } = await landingReflection(t, events);
    assert.equal(input.verifiedLanding, undefined);
  }
});

function recordRepair(parent: HostTask, actor: { component: string; activity: string }) {
  const note = (observation: Record<string, unknown>) => {
    parent.note(observation);
    return { execution: parent.taskID, sequence: parent.journal.timeline().at(-1)!.sequence };
  };
  note({ nativeStarted: { ...actor, milestone: 'other', activation: 'foreign' } });
  note({ architectureResponseRepair: 'unrelated' });
  const attempt = note({ nativeStarted: { ...actor, activation: 'first' } });
  note({ nativeFinished: { activation: 'first', durationMs: 510 } });
  const diagnostic = 'Invalid catalog entry in fixture';
  const repair = note({
    architectureResponseRepair: diagnostic,
    previousResponse: { summary: 'full rejected content' },
  });
  const retry = note({ nativeStarted: { ...actor, activation: 'second' } });
  return { attempt, repair, retry, diagnostic };
}

test('Reflection links repairs and scopes execution costs to the contribution', async (t) => {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  const actor = { component: 'architecture', activity: 'updating' };
  const { attempt, diagnostic, repair, retry } = recordRepair(parent, actor);
  const operations = recordOperations(parent, actor);
  const call = t.mock.method(parent, 'activate', async () => ({
    summary: 'Identified repetition',
    proposals: [],
  }));
  await reflect(parent, new Agent(new Architecture()), 'planned', new AbortController().signal);
  const input = call.mock.calls.at(-1)!.arguments[2]!.assignment as {
    repairs: unknown;
    originalGoal: string;
    executionProfile: unknown[];
  };
  assert.doesNotMatch(JSON.stringify(input.executionProfile), /unused payload/);
  assert.equal(input.originalGoal, parent.goal);
  assert.equal(input.executionProfile.length, 1);
  assert.deepEqual(input.repairs, [
    { activity: actor.activity, diagnostic, attempt, repair, retry },
  ]);
  assert.doesNotMatch(JSON.stringify(input.repairs), /full rejected content/);
  verifyOperations(input.executionProfile[0], operations);
});

function verifyOperations(
  profile: unknown,
  { first, last, request, sequence }: ReturnType<typeof recordOperations>,
) {
  assert.partialDeepStrictEqual(profile, {
    activity: 'updating',
    activations: 2,
    nativeElapsedMs: 510,
    completed: { 'read-file': 2 },
    repeatedReads: [{ path: 'guide.yaml', sequences: [first, last] }],
    refusals: [
      {
        name: 'lookup',
        request,
        sequence,
        reason: 'Unavailable',
        arguments: { action: 'survey', input: { execution: 'other-run' } },
      },
    ],
  });
}

function recordOperations(parent: HostTask, actor: { component: string; activity: string }) {
  const note = (fields: Record<string, unknown>) => {
    parent.note({ operation: { ...actor, ...fields } });
    return parent.journal.timeline().at(-1)!.sequence;
  };
  const read = { phase: 'completed', name: 'read-file', readPath: 'guide.yaml' };
  const first = note(read);
  note({ ...read, component: 'other' });
  const last = note(read);
  const source = parent.store(
    'mcp-observation.json',
    JSON.stringify({
      name: 'lookup',
      call: 'a',
      phase: 'started',
      args: { action: 'survey', input: { execution: 'other-run', text: 'unused payload' } },
    }),
  );
  const request = note({ name: 'lookup', call: 'a', phase: 'started', source });
  const sequence = note({ name: 'lookup', call: 'a', phase: 'refused', refusal: 'Unavailable' });
  return { first, last, request, sequence };
}
