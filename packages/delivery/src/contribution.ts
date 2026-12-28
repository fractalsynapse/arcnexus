import {
  hostTask,
  openContribution,
  prepareContribution,
  recheckIntegration,
  reconcileCheckpoint,
  publishTaskProgress,
  type ContributionWorkspace,
  type HostTask,
} from '../../execution/src/index.js';
import type { WorkflowServices } from '../../workflow/src/index.js';

const updates = new WeakMap<HostTask, Promise<unknown>>();

/** Leave merge computation and rechecks concurrent. Hold the task ref until publication returns. */
async function serialized<T>(task: HostTask, action: () => Promise<T>) {
  const prior = updates.get(task) ?? Promise.resolve();
  const next = prior.then(action);
  updates.set(task, next);
  try {
    return await next;
  } finally {
    if (updates.get(task) === next) updates.delete(task);
  }
}

/** Retry only a superseded prospective merge. Never replay an acknowledged integration. */
export async function integrateContribution(
  space: ContributionWorkspace,
  verified: string,
  revalidate: (commit: string) => Promise<void>,
  signal: AbortSignal,
  confirm?: () => Promise<void>,
) {
  while (true) {
    signal.throwIfAborted();
    const candidate = prepareContribution(space, verified);
    if (candidate.kind === 'conflict') return candidate;
    if (candidate.kind === 'prospective' && candidate.changed) await revalidate(candidate.head);
    const integrated = await serialized(space.task, async () => {
      signal.throwIfAborted();
      const result = candidate.kind === 'prospective' ? candidate.apply() : candidate;
      if (result && !result.recipient) await confirm?.();
      return result;
    });
    if (integrated) return integrated;
  }
}

/** Bind local integration to the authenticated task and the accepted owner assignment. */
export const hostContribution: NonNullable<WorkflowServices['delivery']['contribution']> = (
  session,
  node,
  lifetime,
) => {
  const task = hostTask(session);
  const workspace = openContribution(task, node);
  return {
    deliveryConflict: workspace.deliveryConflict,
    run: (work) => workspace.run(work, lifetime),
    release: (signal) => workspace.release(signal),
    integrate: (signal) =>
      integrateContribution(
        workspace,
        workspace.verifiedHead(),
        (commit) => recheckIntegration(workspace, node, commit, signal),
        signal,
        async () => {
          await reconcileCheckpoint(task, signal);
          await publishTaskProgress(task, signal);
        },
      ),
  };
};
