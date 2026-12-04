import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowRequests } from '../../src/index.js';
import { connect, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import {
  admittedRefinement,
  retainedBoundary,
  assertReconciliation,
  goalScope,
  goals,
  assertAcknowledgment,
  yieldCapacity,
  submitFocus,
  reclaimYield,
  assertConflictingReplay,
  cancelDuringReentry,
  assertCancelledState,
} from '../fixtures/hosted-yield.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'hosted Refine retains completed child and pinned inventory for yield recovery',
  { skip: !url },
  async (t) => {
    const { coordination, project, root, id, caller } = await admittedRefinement(t);
    const boundary = retainedBoundary(coordination, project, root, id);
    const peer = await connect();
    t.after(() => peer.end());
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.equal(await reader.reconcileYield('operator', id, boundary), undefined);
    assert.equal((await reader.read(caller, id)).state, 'running');
    assert.deepEqual(root.childEvents('First approved goal', goalScope(root)), [
      { outcome: boundary.child.outcome },
    ]);
  },
);

test(
  'committed yield replays after reclaim without retiring the replacement',
  { skip: !url },
  async (t) => {
    const state = await admittedRefinement(t);
    const { root, coordination, project, id, caller, owner, requests } = state;
    const boundary = retainedBoundary(coordination, project, root, id);
    assertAcknowledgment(root);
    const focused = await submitFocus(requests, caller, owner.revision);
    const handoff = yieldCapacity(project, id, focused, owner.revision);
    t.after(() => handoff.pool.close());
    const acknowledgment = await handoff.pool.decide(
      handoff.focused,
      (decision) => root.acknowledgeYield(boundary, decision),
      handoff.yielding,
    );
    assert(acknowledgment, 'Eligible occupied capacity must acknowledge the completed boundary');
    assert.equal((await requests.read(caller, id)).state, 'queued');
    root.close();
    const peer = await connect();
    t.after(() => peer.end());
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.deepEqual(await reader.reconcileYield('operator', id, boundary), acknowledgment);
    await requests.cancel(caller, focused);
    const resumed = await reclaimYield(state, boundary);
    t.after(() => resumed.close());
    const replacement = await reader.read(caller, id);
    assert.deepEqual(await reader.reconcileYield('operator', id, boundary), acknowledgment);
    assert.deepEqual(await reader.read(caller, id), replacement);
    await assertConflictingReplay(reader, id, boundary);
  },
);

test('yield owns the writer before awaiting capacity revalidation', { skip: !url }, async (t) => {
  const state = await admittedRefinement(t);
  const { root, coordination, project, id, caller, owner, requests } = state;
  const boundary = retainedBoundary(coordination, project, root, id);
  assertAcknowledgment(root);
  const focused = await submitFocus(requests, caller, owner.revision);
  const handoff = yieldCapacity(project, id, focused, owner.revision);
  t.after(() => handoff.pool.close());
  await handoff.pool.decide(
    handoff.focused,
    (decision) => cancelDuringReentry(root, boundary, decision, () => handoff.pool.close()),
    handoff.yielding,
  );
  await assertCancelledState(state, boundary);
});
