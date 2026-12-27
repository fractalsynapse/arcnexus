import {
  requestAuthority,
  requestActivity,
} from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { type Milestone } from '../../../direction/src/index.js';
import { steward } from '../../src/index.js';
import { StewardFixture } from '../fixtures/steward.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const steps = ['documentation', 'testing', 'implementation', 'review'];
const milestone: Milestone = {
  id: 'report-delivery',
  owner: 'owner',
  intent: 'Expose aggregated totals',
  dependsOn: [],
  criteria: [{ id: 'sum', description: 'Each row counts exactly once' }],
  steps: steps.map((activity) => ({ activity, checklist: [] })),
};
for (const status of [0, 1]) {
  test('ARC-25 complete self-review precedes formal checks with exit ' + status, async (t) => {
    const { task, trace } = scripted(t, status);
    const agent = new Agent(new Architecture());
    for (const activity of steps) {
      const result = await steward(agent, task, milestone, activity, t.signal);
      if (activity === 'review' && status) {
        assert(
          result.kind === 'repair' && result.activity === 'implementation',
          JSON.stringify(result),
        );
      } else assert.equal(result.kind, 'completed', JSON.stringify({ trace, result }));
    }
    assert.deepEqual(trace, [...steps, 'npm test -- owner']);
  });
}

function scripted(t: import('node:test').TestContext, status: number | ((id: string) => number)) {
  const root = mkdtempSync(join(tmpdir(), 'sequence-'));
  const gate = { after: 'review', commands: ['npm test -- {owner}'] };
  const { task } = new StewardFixture(t, root, [], gate);
  t.after(() => task.close());
  const trace: string[] = [];
  t.mock.method(task, 'activate', async (_: Agent, selection: { activity: string }) => {
    trace.push(selection.activity);
    return {
      kind: 'completed',
      summary: 'Reviewed the public totals and its assertions.',
      edits: [],
      checks: [],
    };
  });
  t.mock.method(task, 'check', async (id: string) => {
    trace.push(id);
    return {
      id,
      status: typeof status === 'function' ? status(id) : status,
      command: 'npm',
      args: ['test'],
      cwd: root,
      log: task.store('owner.log', 'totals'),
      durationMs: 0,
    };
  });

  return { task, trace };
}

function consumerCapture(root: string) {
  const sequence = {
    sequence: steps,
    requested: [],
    verification: { after: 'review', commands: ['npm test -- {owner}'] },
  };
  const activities = {
    documentation: requestActivity,
    testing: requestActivity,
    review: requestActivity,
    implementation: { ...requestActivity, shell: { commands: ['arc-edit'] } },
  };
  const producer = {
    id: 'ledger',
    activityFlow: sequence,
    activities,
    dependencies: { validation: ['other'] },
  };
  const consumer = {
    activityFlow: sequence,
    activities: { ...activities, direct: requestActivity },
    dependencies: { validation: ['ledger'] },
  };
  const authority = requestAuthority(producer, consumer);
  return { ...authority, source: { ...authority.source, root } };
}

for (const failed of [true, false])
  test(
    'ARC-25 validation follows publisher self-review and keeps its assignment, consumer failure ' +
      failed,
    async (t) => {
      const { task, trace } = scripted(t, (id) => Number(failed && id === 'npm test -- other'));
      task.capture = consumerCapture(task.worktree!);
      const node = { ...milestone, owner: 'ledger' };
      const agent = new Agent(new Architecture());
      for (const activity of steps) {
        const result = await steward(agent, task, node, activity, t.signal);
        if (failed && activity === 'review') {
          assert.ok(
            result.kind === 'repair' && result.activity === 'implementation',
            JSON.stringify(result),
          );
          assert.match(result.reason, /Affected consumer other/);
        } else assert.equal(result.kind, 'completed', JSON.stringify(result));
      }
      assert.deepEqual(trace, [...steps, 'npm test -- ledger', 'npm test -- other']);
    },
  );

test('ARC-25 a linked consumer of an earlier contract is verified on the real producer tree', async (t) => {
  const { task, trace } = scripted(t, (id) => Number(id === 'npm test -- other'));
  const capture = consumerCapture(task.worktree!);
  const ledger = { ...capture.components.ledger!, dependencies: { validation: [] } };
  task.capture = { ...capture, components: { ...capture.components, ledger } };
  const contract = { ...milestone, owner: 'ledger', id: 'describe', contribution: 'amendment' };
  const client = { ...milestone, owner: 'other', id: 'reader', dependsOn: [contract.id] };
  const node = { ...milestone, owner: 'ledger', dependsOn: [client.id] };
  task.note({
    plan: {
      focus: { purpose: 'Show totals', objectives: ['Publish'], constraints: [] },
      milestones: [contract, client, node],
    },
  });
  const result = await steward(new Agent(new Architecture()), task, node, 'review', t.signal);
  assert.equal(result.kind, 'repair');
  assert.deepEqual(trace, ['review', 'npm test -- ledger', 'npm test -- other']);
});

test('ARC-25 a failed historical assertion never becomes a candidate Testing command on repair', async (t) => {
  const { task, trace } = scripted(t, 0);
  const command = 'npm test -- owner',
    owner = milestone.owner;
  const scope = { owner, activity: 'testing', expected: 'fail' };
  const log = task.store('historical.log', 'compile failed');
  const check = { id: command, status: 1, diagnostic: 'compiler failure', log };
  const obligation = {
    assignment: milestone.id,
    authority: task.capture.source.revision,
    criteria: ['sum'],
  };
  task.note({ check, scope, obligation });
  const pending = () => task.pendingCheck({ owner, activity: 'testing' });
  assert.equal(pending()?.log, log);
  const regressionReplay = { milestone: milestone.id, owner, command, log, matched: false };
  task.note({ regressionReplay: { ...regressionReplay, milestone: 'unrelated' } });
  assert.equal(pending()?.log, log);
  task.note({ regressionReplay });
  const result = await steward(new Agent(new Architecture()), task, milestone, 'testing', t.signal);
  assert.deepEqual(trace, ['testing']);
  assert.equal(result.kind, 'completed');
});
