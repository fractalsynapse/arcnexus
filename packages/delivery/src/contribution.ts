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

import type { WorkflowServices } from '../../workflow/src/index.js';
import {
  hostTask,
  openContribution,
  recheckIntegration,
  reconcileCheckpoint,
  publishTaskProgress,
} from '../../execution/src/index.js';

/** Bind local integration to the authenticated task and the accepted owner assignment. */
export const hostContribution: NonNullable<WorkflowServices['delivery']['contribution']> = (
  session,
  node,
) => {
  const task = hostTask(session);
  const workspace = openContribution(task, node);
  return {
    run: (work) => workspace.run(work),
    async integrate(signal) {
      const result = await integrateContribution(
        workspace,
        workspace.verifiedHead(),
        (commit) => recheckIntegration(task, node, commit, signal),
        signal,
      );
      if (result.kind === 'integrated') {
        await reconcileCheckpoint(task, signal);
        await publishTaskProgress(task, signal);
      }
      return result;
    },
  };
};
