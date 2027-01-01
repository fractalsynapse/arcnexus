import type { HostTask } from '../../execution/src/index.js';
import { taskRepository } from '../../execution/src/repository.js';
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
  try {
    await retireTaskBranch(task, publisher, branch, signal);
  } catch (cause) {
    signal.throwIfAborted();
    throw new StagingProviderUnavailable(
      'Staging is verified. Retry deleting the landed task branch.',
      { cause },
    );
  }
  task.note({ taskBranchDeleted: { branch, remote: task.capture.source.remote } });
}

async function retireTaskBranch(
  task: HostTask,
  publisher: HostedGitDelivery,
  branch: string,
  signal: AbortSignal,
) {
  if (publisher.retireTaskBranch) {
    const result = await publisher.retireTaskBranch(branch, signal);
    if (result.kind !== 'retired') throw new Error(result.reason);
    return;
  }
  const repository = taskRepository(task, signal);
  if (!repository.deleteBranch)
    throw new Error('The collaboration repository cannot delete the task branch');
  await repository.deleteBranch(branch);
}
