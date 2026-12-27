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

function scripted(t: import('node:test').TestContext, status: number) {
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
      status,
      command: 'npm',
      args: ['test'],
      cwd: root,
      log: task.store('owner.log', 'totals'),
      durationMs: 0,
    };
  });

  return { task, trace };
}
