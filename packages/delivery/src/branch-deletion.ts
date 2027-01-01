import type { HostTask } from '../../execution/src/index.js';
import { taskReview } from '../../execution/src/repository.js';
import type { HostedGitDelivery } from './index.js';
import type { Publication } from './publication.js';
import { StagingProviderUnavailable } from './staging-integration.js';

/** Retire the landed task branch after merge; a recorded deletion makes retry idempotent. */
export async function deleteLandingBranch(
  task: HostTask,
  publication: Publication,
  publisher: HostedGitDelivery,
  signal: AbortSignal,
) {
  if (publication.contributor || !publication.branch.endsWith('-task')) return;
  const branch = publication.branch;
  if (
    task
      .observations<{ taskBranchDeleted?: { branch?: string } }>()
      .some((event) => event.taskBranchDeleted?.branch === branch)
  )
    return;
  const provider = taskReview(task, signal, publisher.review);
  try {
    if (!provider.deleteBranch)
      throw new Error('The collaboration provider cannot delete the task branch');
    await provider.deleteBranch(branch);
  } catch (cause) {
    signal.throwIfAborted();
    throw new StagingProviderUnavailable(
      'Staging is verified. Retry deleting the landed task branch.',
      { cause },
    );
  }
  task.note({ taskBranchDeleted: { branch, remote: task.capture.source.remote } });
}
