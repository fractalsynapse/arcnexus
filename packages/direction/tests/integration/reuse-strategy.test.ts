import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { HostTask } from '../../../execution/src/index.js';
import { graphRevision } from '../../../workflow/src/index.js';
import { bindAssignmentSequence, direct, type Plan } from '../../src/index.js';
import { directionCatalog } from '../fixtures/revision.js';
export const suite = { owner: 'direction', level: 'integration', tags: ['regression'] } as const;

function attempts(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'strategy-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const capture = directionCatalog();
  const open = (attempt: string, goal = 'Preserve package ordering') => {
    const journal = new Coordination(root).admit(capture.source.remote, goal, true, attempt);
    assert(journal && 'close' in journal);
    return new HostTask(
      { capture, common: root, base: 'staging', executable: '', fresh: true, storage: root },
      goal,
      journal,
    );
  };
  return { open, plan: strategy(capture) };
}
function strategy(capture: ReturnType<typeof directionCatalog>) {
  const assignment = {
    id: 'catalog',
    owner: 'direction',
    intent: 'Verify stable inventory',
    criteria: [{ id: 'stable', description: 'Ordering remains stable.' }],
    dependsOn: [],
  };
  const sibling = {
    ...assignment,
    id: 'portal',
    owner: 'other',
    criteria: [{ id: 'portal', description: 'Show existing entries' }],
  };
  const child = {
    ...sibling,
    id: 'consumer',
    criteria: [{ id: 'view', description: 'Consume the new order' }],
    dependsOn: [assignment.id],
  };
  const plan: Plan = {
    focus: { purpose: 'Order entries', objectives: ['Sort'], constraints: ['Stable'] },
    milestones: [assignment, sibling, child].map((a) => bindAssignmentSequence(capture, a)),
  };
  return plan;
}

function secondAttempt(t: TestContext, goal?: string, tamper = false) {
  const { open, plan } = attempts(t);
  const first = open('first');
  const graph = graphRevision(first, plan);
  first.record({ plan, graph: tamper ? { ...graph, identity: 'invalid' } : graph });
  first.note({
    milestoneClosed: { id: 'catalog', head: 'never-import' },
    checkpoint: 'never-import',
  });
  first.journal.finish({ kind: 'failed', reason: 'Unexpected external outage' });
  first.close();
  const next = open('fresh', goal);
  t.after(() => next.close());
  const called = t.mock.method(next, 'activate', async () => ({
    kind: 'question',
    question: 'Reassess',
    evidence: [],
  }));
  const run = () => direct(new Agent(new Architecture()), next, t.signal);
  return { first, plan, graph, next, called, run };
}

test('DI-6 clean attempts reuse verified strategy, never old state, decisions or implementation', async (t) => {
  const { next, plan, first, graph, called, run } = secondAttempt(t);
  assert.deepEqual(await run(), { kind: 'plan', plan });
  assert.equal(called.mock.callCount(), 0);
  assert.notEqual(next.taskID, first.taskID);
  const events = JSON.stringify(next.history());
  assert(!events.includes('never-import'));
  assert(events.includes(graph.identity));
});

test('DI-6 unrelated objectives are planned independently', async (t) => {
  const { called, run } = secondAttempt(t, 'Publish different data');
  await run();
  assert.equal(called.mock.callCount(), 1);
});

test('DI-6 never consume a corrupted strategy chain', async (t) => {
  const { called, run } = secondAttempt(t, undefined, true);
  await assert.rejects(run, /Inconsistent retained execution graph/);
  assert.equal(called.mock.callCount(), 0);
});

for (const drift of [false, true])
  test(
    'DI-6 a changed dependency invalidates its consumers while retaining independent assignments, drift=' +
      drift,
    async (t) => {
      const { next, called, plan, run } = secondAttempt(t);
      const source = {
        ...next.capture.source,
        revision: 'newer',
        changedSince: () => [{ path: 'acting/inventory.ts', kind: 'M' }],
      };
      next.capture = { ...next.capture, source };
      const updated = plan.milestones.map(({ steps, ...m }) =>
        m.id === 'catalog' || (drift && m.id === 'portal')
          ? { ...m, intent: 'Update the index' }
          : m,
      );
      called.mock.mockImplementation(async () => ({
        kind: 'plan',
        plan: { focus: plan.focus, milestones: updated },
      }));
      if (drift) await assert.rejects(run, /Preserve accepted strategy/);
      else assert.equal(((await run()) as { kind: string }).kind, 'plan');
      const context = called.mock.calls[0]!.arguments[2]!.assignment as {
        priorStrategy: { invalidated: string[] };
      };
      assert.deepEqual(context.priorStrategy.invalidated, ['catalog', 'consumer']);
    },
  );
