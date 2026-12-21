import type {
  Journal,
  RequiredCheckAssignment,
  WorkflowRequests,
} from '../../coordination/src/index.js';
import { isDeepStrictEqual } from 'node:util';

type Recorded = Awaited<ReturnType<WorkflowRequests['requiredCheckHistory']>>[number];

/** Preserve the exact receipt and activity. A recovered result still needs independent verification. */
export function requiredCheckContinuation(
  saved: Recorded | undefined,
  current: RequiredCheckAssignment,
  journal: Pick<Journal, 'retainsRun'>,
) {
  if (!saved || saved.released) return;
  const { assignment, result } = saved;
  if (!result || result.outcome.kind === 'cleanup-failed')
    return {
      hold: 'Reconcile pending PostgreSQL attempt and owned cleanup: ' + assignment.attempt,
    };
  if (!isDeepStrictEqual(context(assignment), context(current))) return;
  if (!isDeepStrictEqual(result.assignment, assignment))
    return { hold: 'Reconcile inconsistent PostgreSQL receipt evidence' };
  // Returning a failed observation to its replacement is not an acceptance decision.
  const replayFailure = result.outcome.kind === 'failed' && journal.retainsRun(assignment.run);
  if (result.outcome.kind !== 'passed' && !replayFailure)
    return {
      hold:
        'Reconcile unchanged PostgreSQL ' +
        result.outcome.kind +
        ' before another attempt: ' +
        result.artifacts.join(', '),
    };
  return { recover: result };
}

/** Compare the original obligation independently of the worker generation and ephemeral server. */
function context(input: RequiredCheckAssignment) {
  const { id, run, fixture, attempt, ...identity } = input;
  return identity;
}
