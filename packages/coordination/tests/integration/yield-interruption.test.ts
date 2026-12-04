import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowRequests, readImportedTimeline } from '../../src/index.js';
import { connect, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import {
  admittedRefinement,
  retainedBoundary,
  assertAcknowledgment,
  assertReconciliation,
  submitFocus,
  yieldCapacity,
  assertCancelledState,
  reclaimYield,
} from '../fixtures/hosted-yield.js';
import { YieldTransportControl } from '../fixtures/yield-transport.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

for (const lock of ['project', 'receipt'] as const) {
  test(
    'yield cancellation exits its peer during confirmed ' + lock + ' lock wait',
    { skip: !url },
    async (t) => {
      const control = new YieldTransportControl();
      const state = await admittedRefinement(t, control.decorate);
      const boundary = retainedBoundary(state.coordination, state.project, state.root, state.id);
      assertAcknowledgment(state.root);
      control.arm('observe');
      const focused = await submitFocus(state.requests, state.caller, state.owner.revision);
      const handoff = yieldCapacity(state.project, state.id, focused, state.owner.revision);
      const blocker = await connect();
      t.after(() => blocker.end());
      t.after(() => handoff.pool.close());
      await blocker.query('BEGIN');
      try {
        await acquireBlocker(blocker, state, lock);
        await cancelBlockedYield(state, boundary, handoff, blocker, control);
      } finally {
        await blocker.query('ROLLBACK');
      }
      assert.equal(control.requested, 0, 'Pre-dispatch cancellation must never request COMMIT');
      await assertCancelledState(state, boundary);
    },
  );
}

async function acquireBlocker(
  blocker: Awaited<ReturnType<typeof connect>>,
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  lock: 'project' | 'receipt',
) {
  if (lock === 'project')
    await blocker.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || $1, 0))",
      [state.project],
    );
  else
    await blocker.query(
      'SELECT id FROM arcnexus_coordination.workflow_requests WHERE project=$1 AND id=$2 FOR UPDATE',
      [state.project, state.id],
    );
}

async function cancelBlockedYield(
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  boundary: ReturnType<typeof retainedBoundary>,
  handoff: ReturnType<typeof yieldCapacity>,
  blocker: Awaited<ReturnType<typeof connect>>,
  control: YieldTransportControl,
) {
  const root = state.root;
  assertAcknowledgment(root);
  const operation = handoff.pool.decide(
    handoff.focused,
    (decision) => root.acknowledgeYield(boundary, decision),
    handoff.yielding,
  );
  const rejected = assert.rejects(operation);
  const premature = operation.then(
    () => assert.fail('Yield settled before the confirmed lock wait'),
    (error: unknown) => Promise.reject(error),
  );
  const observation = new AbortController();
  try {
    await Promise.race([waitForLock(blocker, state.application, observation.signal), premature]);
  } finally {
    observation.abort();
    handoff.pool.close();
  }
  await rejected;
  await control.exited();
}

async function waitForLock(
  observer: Awaited<ReturnType<typeof connect>>,
  application: string,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    await observer.query('SELECT pg_stat_clear_snapshot()');
    const result = await observer.query(
      `SELECT pid FROM pg_stat_activity WHERE application_name=$1
       AND pg_backend_pid() = ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'`,
      [application],
    );
    if (result.rows.length) {
      assert.equal(result.rows.length, 1, 'Only the addressed root may wait behind this blocker');
      return;
    }
  }
}

for (const mode of ['delivered', 'withheld'] as const) {
  test(
    'uncertain COMMIT reconciles after ' + mode + ' transport delivery',
    { skip: !url },
    async (t) => {
      const control = new YieldTransportControl();
      const state = await admittedRefinement(t, control.decorate);
      const boundary = retainedBoundary(state.coordination, state.project, state.root, state.id);
      const root = state.root;
      assertAcknowledgment(root);
      control.arm(mode);
      const focused = await submitFocus(state.requests, state.caller, state.owner.revision);
      const handoff = yieldCapacity(state.project, state.id, focused, state.owner.revision);
      t.after(() => handoff.pool.close());
      const operation = handoff.pool.decide(
        handoff.focused,
        (decision) => root.acknowledgeYield(boundary, decision),
        handoff.yielding,
      );
      const rejected = assert.rejects(operation);
      await Promise.race([
        control.intercepted,
        operation.then(() => assert.fail('COMMIT reply escaped interception')),
      ]);
      handoff.pool.close();
      await rejected;
      await control.exited();
      await state.requests.cancel(state.caller, focused);
      await reconcileUncertain(state, boundary, mode);
      control.assertDelivery(mode);
    },
  );
}

async function reconcileUncertain(
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  boundary: ReturnType<typeof retainedBoundary>,
  mode: 'delivered' | 'withheld',
) {
  const peer = await connect();
  try {
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    const acknowledgment = await reader.reconcileYield('operator', state.id, boundary);
    if (mode === 'withheld') {
      assert.equal(acknowledgment, undefined);
      await assertCancelledState(state, boundary);
    } else {
      assert(acknowledgment, 'A lost response must not erase a committed acknowledgment');
      assert.equal(acknowledgment.receipt, state.id);
      assert.deepEqual(acknowledgment.boundary, boundary);
      await verifyCommitted(state, boundary, reader, acknowledgment, peer);
    }
  } finally {
    await peer.end();
  }
}

async function verifyCommitted(
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  boundary: ReturnType<typeof retainedBoundary>,
  reader: WorkflowRequests,
  acknowledgment: unknown,
  peer: Awaited<ReturnType<typeof connect>>,
) {
  assertReconciliation(reader);
  assert.equal((await reader.read(state.caller, state.id)).state, 'queued');
  const resumed = await reclaimYield(state, boundary);
  try {
    const replacement = await reader.read(state.caller, state.id);
    const before = await readImportedTimeline(peer, state.project, state.root.taskID);
    assert.deepEqual(await reader.reconcileYield('operator', state.id, boundary), acknowledgment);
    assert.deepEqual(await reader.read(state.caller, state.id), replacement);
    assert.deepEqual(await readImportedTimeline(peer, state.project, state.root.taskID), before);
    await assertNonterminalHistory(state);
  } finally {
    resumed.close();
  }
}

async function assertNonterminalHistory(state: Awaited<ReturnType<typeof admittedRefinement>>) {
  const peer = await connect();
  try {
    const timeline = await readImportedTimeline(peer, state.project, state.root.taskID);
    assert(
      !timeline.events.some(
        (event) =>
          event.taskID === state.root.taskID &&
          event.observation &&
          typeof event.observation === 'object' &&
          'outcome' in event.observation,
      ),
      'Yield must not finish the invocation',
    );
  } finally {
    await peer.end();
  }
}
