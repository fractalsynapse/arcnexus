import { prepareContribution, type ContributionWorkspace } from '../../execution/src/index.js';

/** Retry only a superseded prospective merge. Never replay an acknowledged integration. */
export async function integrateContribution(
  space: ContributionWorkspace,
  verified: string,
  revalidate: (commit: string) => Promise<void>,
  signal: AbortSignal,
) {
  while (true) {
    signal.throwIfAborted();
    const candidate = prepareContribution(space, verified);
    if (candidate.kind !== 'prospective') return candidate;
    if (candidate.changed) await revalidate(candidate.head);
    signal.throwIfAborted();
    const integrated = candidate.apply();
    if (integrated) return integrated;
  }
}
