import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';
import { fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

const goal = 'Preserve exact approved architecture.';

/** Create legacy cycle history before public cutover, without rewriting PostgreSQL rows. */
async function legacy(t: TestContext, renewed: boolean) {
  const state = await fixture(t);
  if (renewed) {
    const completed = state.sqlite.admit(state.project, goal, true, 'architecture:update', true);
    assert(completed instanceof Journal);
    completed.finish({ kind: 'planned' });
    completed.close();
  }
  const root = state.sqlite.admit(state.project, goal, true, 'architecture:update', true);
  assert(root instanceof Journal);
  const decision = {
    architectureDecision: { id: 'exact-proposal', action: 'approve', baseline: 'captured' },
  };
  root.record(decision);
  root.record({ architectureDelivery: 'exact-proposal' });
  root.finish({ kind: 'failed', reason: 'Interrupted approved delivery' });
  root.close();
  await state.setup.cutover(state.directory, state.project);
  const requests = new WorkflowRequests(state.database);
  const caller = { remote: state.project, principal: 'operator' };
  const id = randomUUID();
  const owner = { remote: state.project, worker: randomUUID(), revision: 'captured' };
  await requests.submit(caller, id, { command: 'architecture_update', feedback: goal }, 'captured');
  assert.equal((await requests.claim(owner))?.id, id);
  await requests.bind(owner, id, root.taskID);
  await requests.settle(owner, id, { kind: 'failed' });
  return { ...state, requests, caller, owner, id, root, decision };
}

/** Reopen the exact approved checkpoint and require null provenance to survive claiming. */
async function retry(state: Awaited<ReturnType<typeof legacy>>) {
  const receipt = await state.requests.read(state.caller, state.id);
  const checkpoint = await state.requests.retryCheckpoint(state.caller, receipt);
  assert(checkpoint?.kind === 'architecture');
  const queued = await state.requests.queueRetry(state.caller, checkpoint);
  assert(queued);
  const claimed = await state.requests.claim({ ...state.owner, request: state.id });
  assert(claimed?.continuation);
  assert.deepEqual(claimed.continuation, {
    execution: state.root.taskID,
    proposal: 'exact-proposal',
    baseline: 'captured',
    afterRun: state.root.run,
    source: state.id,
    scopeReceipt: null,
  });
  return claimed.continuation;
}

for (const renewed of [false, true]) {
  test(
    'legacy-null approved continuation preserves renewed cycle=' + renewed,
    { skip: !url },
    async (t) => {
      const state = await legacy(t, renewed);
      await retry(state);
      const coordination = hostedProjectCoordination({
        project: state.project,
        worker: state.owner.worker,
        request: state.id,
        exclusivePublication: true,
        connectionString: url!,
      });
      const resumed = coordination.admit(state.project, goal, true, 'architecture:update', true);
      assert(resumed instanceof Journal);
      t.after(() => resumed.close());
      assert.equal(resumed.taskID, state.root.taskID);
      assert.notEqual(resumed.run, state.root.run);
      assert(
        resumed.retained?.events.some(
          (event) => JSON.stringify(event) === JSON.stringify(state.decision),
        ),
      );
      assert.equal(
        (await state.requests.read(state.caller, state.id)).execution,
        state.root.taskID,
      );
      await assertReclaimed(state, resumed);
    },
  );
}

/** Require worker-loss reclaim to retain the original approved continuation coordinates. */
async function assertReclaimed(state: Awaited<ReturnType<typeof legacy>>, resumed: Journal) {
      resumed.close();
      assert.equal(
        await state.requests.recover({ ...state.owner, request: state.id }, () => true),
        true,
      );
      const reclaimed = await state.requests.claim({ ...state.owner, request: state.id });
      assert.equal(reclaimed?.continuation?.scopeReceipt, null);
      assert.equal(reclaimed?.continuation?.afterRun, state.root.run);
      assert.equal(reclaimed?.continuation?.execution, state.root.taskID);
}
