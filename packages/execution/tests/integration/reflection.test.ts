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
    [[sequence]],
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

function recordComparison(t: TestContext, parent: HostTask) {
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
  parent.note({ architectureOptimization: report });
  const sequence = parent.journal.timeline().at(-1)!.sequence;
  const selection = { ...actor, revision: report.revision, before, execution: parent.taskID };
  return { sequence, previous: mockPrior(t, parent, selection) };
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
