import { requiredCheckContinuation } from '../../../packages/workflow/src/index.js';
import type { WorkflowRequests } from '../../../packages/coordination/src/index.js';
import type { PostgreSQLBinding } from '../../../packages/execution/src/index.js';
type Admission = NonNullable<PostgreSQLBinding['admission']>;

/** Couple the admitted worker to its own receipt, outside the candidate and model parameter surface. */
export function hostedPrivateCheck(
  owner: { remote: string; worker: string; request: string },
  requests: WorkflowRequests,
  declaration: PostgreSQLBinding['declaration'],
  provider: Pick<Admission, 'provider' | 'prepare' | 'dispose'>,
): PostgreSQLBinding {
  const fence = { ...owner };
  return {
    declaration: declaration && Object.freeze({ ...declaration }),
    admission: {
      project: fence.remote,
      receipt: fence.request,
      provider: provider.provider,
      async reconcile(scope, journal) {
        const key = scope.milestone;
        const history = await requests.reconcileRequiredChecks(fence, journal, provider, key);
        const last = history.findLast(({ assignment: a }) => sameCommand(a, scope));
        return (current) => requiredCheckContinuation(last, current, journal);
      },
      assign: (input) => requests.assignRequiredCheck(fence, input),
      complete: (result) => requests.completeRequiredCheck(fence, result),
      prepare: (input, signal) => provider.prepare(input, signal),
      dispose: (input) => provider.dispose(input),
    },
  };
}

function sameCommand(
  input: Parameters<Admission['assign']>[0],
  scope: Parameters<Admission['reconcile']>[0],
) {
  return (
    input.owner === scope.owner &&
    input.activity === scope.activity &&
    input.check.command === scope.command
  );
}
