import assert from 'node:assert/strict';
import type { Journal, StagingBarrier } from '../../../coordination/src/index.js';

export const fixtureReceipt = 'fixture-receipt';
interface LeaseState {
  pending: boolean;
  begun: number;
  barrier?: StagingBarrier;
}

/** Model the PostgreSQL effect and retained checks when a test only replaces the lease. */
export function fixtureStagingLease(
  options: { task?: () => string; prohibitDispatch?: boolean } = {},
) {
  const state: LeaseState = { pending: false, begun: 0 };
  const resolved = async () => {
    assert(state.pending);
    state.pending = false;
  };
  const withLease: Journal['withStagingIntegration'] = async (run) => {
    return run({
      pending: state.pending,
      async begin() {
        assert(!options.prohibitDispatch, 'Unexpected dispatch');
        assert(!state.pending);
        state.pending = true;
        state.begun++;
      },
      resolved,
      ...fixtureBarrier(state, resolved, options.task),
    });
  };
  return {
    withLease,
    isPending: () => state.pending,
    state: () => ({ pending: state.pending, begun: state.begun }),
  };
}

function fixtureBarrier(
  state: LeaseState,
  resolved: () => Promise<void>,
  task?: () => string,
): Pick<
  Parameters<Parameters<Journal['withStagingIntegration']>[0]>[0],
  'barrier' | 'authorize' | 'confirmed' | 'failed' | 'verified'
> {
  return {
    barrier: async () => state.barrier,
    authorize: async () => {},
    async confirmed(landing) {
      state.barrier = { ...landing, receipt: fixtureReceipt, task: task?.() ?? 'fixture' };
      await resolved();
    },
    async failed(landing, failure) {
      assert(state.barrier?.commit === landing.commit);
      state.barrier = { ...state.barrier, failure };
    },
    async verified(landing) {
      assert(state.barrier?.commit === landing.commit);
      state.barrier = undefined;
    },
  };
}
