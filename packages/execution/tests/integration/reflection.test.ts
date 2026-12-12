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
            boundary: 'architecture/updating',
            improvement: 'Document the worker readiness check.',
            success: 'The next update reports readiness before proposing changes.',
            observations: [sequence],
          },
        ],
      };
    },
  );
}
