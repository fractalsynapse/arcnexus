import {
  DirectorResponseError,
  scheduledSupplier,
  type DirectionResult,
  type Plan,
  type RevisionFeedback,
} from '../../direction/src/index.js';
import type { Capture } from '../../architecture/src/index.js';
import { stopped } from './services.js';

/** Correct a malformed Director response while distinct validation findings make progress. */
export async function recoverPlanResponse(
  propose: () => Promise<unknown>,
  validate: (response: unknown) => DirectionResult,
  repair: (diagnostic: string) => Promise<unknown>,
  signal: AbortSignal,
  evidence: readonly string[],
) {
  const seen = new Set<string>();
  let request = propose;
  while (true) {
    try {
      return validate(await request());
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof DirectorResponseError)) throw error;
      if (seen.has(error.identity))
        return stopped(
          'blocked',
          `Director repeated an unchanged validation finding: ${error.message}`,
          evidence,
        );
      seen.add(error.identity);
      request = () => repair(error.message);
    }
  }
}

/** Keep supplier sequencing attached to the accepted plan and captured completion cursor. */
export function planCheckpoint(
  prior: Plan | undefined,
  plan: Plan,
  reason: RevisionFeedback | undefined,
  completed: number,
  positions: ReadonlyMap<string, number>,
  capture?: Capture,
) {
  if (!prior || reason?.kind !== 'supplier') return { plan };
  const milestone = scheduledSupplier(prior, plan, reason, completed, positions, capture);
  return milestone
    ? { plan, supplier: { milestone, request: reason } }
    : stopped(
        'blocked',
        `The Director must schedule runnable supplier work for ${reason.owner} before ${reason.requester}`,
        reason.evidence,
      );
}
