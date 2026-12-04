import assert from 'node:assert/strict';
import test from 'node:test';
import type { CapacityHandoff } from '../../../../apps/launcher/src/index.js';
import { connect, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import {
  admittedRefinement,
  retainedBoundary,
  submitFocus,
  yieldCapacity,
} from '../fixtures/hosted-yield.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

/** Pause the public handoff before acquiring provider dispatch. */
class QueuedCapacity {
  private enter!: () => void;
  private release!: () => void;
  readonly entered = new Promise<void>((resolve) => {
    this.enter = resolve;
  });
  private readonly released = new Promise<void>((resolve) => {
    this.release = resolve;
  });

  /** Retain Launcher's real observation and commit capability. */
  constructor(private readonly pool: CapacityHandoff) {}

  /** Queue acquisition without substituting a snapshot for the real capability. */
  async decide<T>(
    target: Parameters<CapacityHandoff['decide']>[0],
    consumer: (scope: Parameters<Parameters<CapacityHandoff['decide']>[1]>[0]) => Promise<T>,
    yielding?: Parameters<CapacityHandoff['decide']>[0],
  ): Promise<T> {
    this.enter();
    await this.released;
    return this.pool.decide(target, consumer, yielding);
  }

  /** Release after independent database probes and eligibility changes. */
  proceed() {
    this.release();
  }
}

type State = Awaited<ReturnType<typeof admittedRefinement>>;

for (const kind of ['yield', 'claim']) {
  for (const cancel of [false, true]) {
    test(
      kind + ' acquires capacity before database locks; cancelled focus=' + cancel,
      { skip: !url },
      async (t) => {
        const state = await admittedRefinement(t);
        const boundary = retainedBoundary(state.coordination, state.project, state.root, state.id);
        const focus = await submitFocus(state.requests, state.caller, state.owner.revision);
        const handoff = yieldCapacity(
          state.project,
          state.id,
          focus,
          state.owner.revision,
          kind === 'claim',
        );
        t.after(() => handoff.pool.close());
        const queue = new QueuedCapacity(handoff.pool);
        const input = { ...handoff, capacity: queue, signal: new AbortController().signal };
        const operation = acquire(state, boundary, input, kind);
        const settled = operation.then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
        await inspectQueued(state, focus, kind, cancel, queue, settled);
        const result = await settled;
        if ('error' in result) throw result.error;
        if (cancel) assert.equal(result.value, undefined);
        else assert(result.value, 'Eligible work must proceed after ordinary serialization');
        await assertReceipts(state, focus, kind, cancel);
      },
    );
  }
}

function acquire(
  state: State,
  boundary: ReturnType<typeof retainedBoundary>,
  input: ReturnType<typeof yieldCapacity> & { capacity: QueuedCapacity; signal: AbortSignal },
  kind: string,
): Promise<unknown> {
  if (kind === 'yield') {
    const root = state.root as typeof state.root & {
      acknowledgeYield(
        boundary: ReturnType<typeof retainedBoundary>,
        acquisition: typeof input,
      ): Promise<unknown>;
    };
    assert.equal(typeof root.acknowledgeYield, 'function', 'Public yield acquisition must exist');
    return root.acknowledgeYield(boundary, input);
  }
  const claim = state.requests.claim.bind(state.requests) as (
    owner: { remote: string; worker: string; request: string; revision: string },
    acquisition: { capacity: QueuedCapacity; target: typeof input.focused; signal: AbortSignal },
  ) => Promise<unknown>;
  return claim(
    { ...state.owner, worker: 'focused-worker', request: input.focused.receipt },
    { capacity: input.capacity, target: input.focused, signal: input.signal },
  );
}

async function probeLocks(state: State, focus: string) {
  const peer = await connect();
  try {
    await peer.query('BEGIN');
    const lock = await peer.query(
      "SELECT pg_try_advisory_xact_lock(hashtextextended('arcnexus/host/' || $1, 0)) AS acquired",
      [state.project],
    );
    assert.equal(lock.rows[0].acquired, true, 'Queued dispatch retained the project lock');
    const rows = await peer.query(
      'SELECT id FROM arcnexus_coordination.workflow_requests WHERE project=$1 AND id=ANY($2::uuid[]) FOR UPDATE NOWAIT',
      [state.project, [state.id, focus]],
    );
    assert.deepEqual(rows.rows.map((row) => row.id).sort(), [state.id, focus].sort());
  } finally {
    await peer.query('ROLLBACK');
    await peer.end();
  }
}

async function assertReceipts(state: State, focus: string, kind: string, cancel: boolean) {
  const peer = await connect();
  try {
    const { WorkflowRequests } = await import('../../src/index.js');
    const reader = new WorkflowRequests(peer);
    const root = await reader.read(state.caller, state.id);
    const focused = await reader.read(state.caller, focus);
    assert.equal(root.execution, state.root.taskID);
    assert.equal(root.state, kind === 'yield' && !cancel ? 'queued' : 'running');
    assert.equal(focused.state, cancel ? 'finished' : kind === 'claim' ? 'running' : 'queued');
  } finally {
    await peer.end();
  }
}

async function inspectQueued(
  state: State,
  focus: string,
  kind: string,
  cancel: boolean,
  queue: QueuedCapacity,
  settled: Promise<unknown>,
) {
  try {
    await Promise.race([
      queue.entered,
      settled.then(() => assert.fail('Capacity acquisition bypassed')),
    ]);
    if (kind === 'yield') assert.throws(() => state.root.assertWriter());
    await probeLocks(state, focus);
    if (cancel) await cancelFocus(state, focus);
  } finally {
    queue.proceed();
  }
}

async function cancelFocus(state: State, focus: string) {
  const peer = await connect();
  try {
    const { WorkflowRequests } = await import('../../src/index.js');
    await new WorkflowRequests(peer).cancel(state.caller, focus);
  } finally {
    await peer.end();
  }
}
