import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { type Milestone } from '../../../direction/src/index.js';
import { steward, type CommandObservation } from '../../src/index.js';
import { native, workerMcp } from '../fixtures/worker-mcp.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const scope = { owner: 'beta', activity: 'maintenance' };
const milestone: Milestone = {
  id: 'current',
  owner: scope.owner,
  criteria: [{ id: 'fixture', description: 'Fixture passes' }],
  steps: [
    {
      activity: scope.activity,
      checklist: [{ id: 'work', criteria: ['fixture'], expected: 'Fixture passes' }],
    },
  ],
};

const command = 'node src/beta/check.mts';
test(
  'a supplier handoff preserves an observed failure when the steward resumes',
  native,
  async (t) => {
    const { task, call, activation } = await failingWorker(t);
    const agent = new Agent(new Architecture());
    const run = () => steward(agent, task, milestone, scope.activity, t.signal);
    let resumed = false;
    t.mock.method(task, 'activate', async () => {
      if (resumed) return { kind: 'completed', edits: [], checks: [] };
      resumed = true;
      assert.equal((await call(command + ' || cat src/beta/check.mts')).status, 0);
      await call('arc-supplier', {
        owner: 'alpha',
        milestone: 'supplier',
        reason: 'Distinct work',
      });
      return activation.finish({});
    });
    assert.equal((await run()).kind, 'supplier');
    const observed = task
      .observations<{ command?: CommandObservation }>()
      .findLast((e) => e.command)?.command;
    assert.equal(observed?.status, 7);
    assert.equal(task.pendingCheck(scope)?.log, observed.log);
    assert.equal(task.pendingCheck({ ...scope, owner: 'alpha' }), undefined);
    const outcome = await run();
    assert(outcome.kind === 'blocked', JSON.stringify(outcome));
    assert.equal(outcome.failedCheck?.expected, 'pass');
    assert.equal(outcome.failedCheck?.status, 7);
    assert.equal(outcome.failedCheck?.log, observed.log);
  },
);

function failingWorker(t: import('node:test').TestContext) {
  return workerMcp(t, {
    commands: ['node', 'cat', 'arc-supplier'],
    verification: [command],
    files: { 'src/beta/check.mts': "console.error('fixture diagnostic'); process.exit(7)" },
  });
}
