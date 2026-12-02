import { isDeepStrictEqual } from 'node:util';
import { recoveryPublication, type StagingRecovery } from '../../coordination/src/index.js';
import type { HostTask } from '../../execution/src/index.js';
import type { Publication } from './publication.js';
import { StagingProviderUnavailable } from './staging-integration.js';

interface Observation {
  gitReview?: unknown;
  gitPublication?: unknown;
  gitLandingConfirmed?: unknown;
  protectedStagingIntegrated?: unknown;
}

/** Revalidate the earlier acceptance and rule out any write before handing a policy hold to preparation. */
export async function repreparePolicyHold(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
) {
  const recovery = task.config.stagingRecovery;
  if (!recovery || publication.parent !== recovery.prior.revision) return false;
  const recorded = recoveryPublication.parse(publication);
  if (!isDeepStrictEqual(recorded, recovery.publication))
    throw new StagingProviderUnavailable(
      'The original candidate differs from its bound staging recovery checkpoint',
    );
  const effects = task
    .observations<Observation>()
    .some(
      (event) =>
        event.gitReview ||
        event.gitPublication ||
        event.gitLandingConfirmed ||
        event.protectedStagingIntegrated,
    );
  if (effects || (await unresolvedEffect(task, recovery, signal)))
    throw new StagingProviderUnavailable(
      'Reconcile the original staging effect before preparing a new candidate',
    );
  return true;
}

/** Observe any still-fenced publication before selecting a new staging parent. */
function unresolvedEffect(
  task: HostTask,
  { receipt, publication }: StagingRecovery,
  signal: AbortSignal,
) {
  return task.journal.withStagingIntegration(
    async (lease) =>
      lease.pending || (await lease.barrier(publication.target))?.receipt === receipt,
    signal,
  );
}
