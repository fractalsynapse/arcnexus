import { isDeepStrictEqual } from 'node:util';
import type { Architecture, Capture } from '../../architecture/src/index.js';
import type { Journal, StagingRecovery } from '../../coordination/src/index.js';
import type { TaskInput } from '../../workflow/src/index.js';
import { git } from './git.js';
import type { HostTask } from './index.js';
import { taskRepository } from './repository.js';
import { refreshPreparedStaging } from './staging-preparation.js';

/** Validate the isolated checkout and trusted worker before attaching a retained receipt. */
export function recoveryGoalCapture(
  architecture: Architecture,
  capture: Capture,
  input: TaskInput,
  runtime: HostTask['config']['runtime'],
) {
  const recovery = input.stagingRecovery;
  if (!recovery) return capture;
  const { prior, revision, publication } = recovery;
  const priorCapture = architecture.capture(capture.source.root, prior.revision);
  if (
    input.scope !== 'hosted:' + recovery.receipt ||
    input.contributor ||
    capture.source.revision !== revision ||
    !isDeepStrictEqual(runtime, recovery.runtime) ||
    priorCapture.source.remote !== capture.source.remote ||
    publication.target !== capture.project.delivery?.baseBranch ||
    publication.target !== priorCapture.project.delivery?.baseBranch ||
    publication.branch !== publication.issue + '-task' ||
    git(capture.source.root, 'merge-base', prior.revision, revision) !== prior.revision
  )
    throw new Error('The retained receipt does not match the approved staging recovery deployment');
  return priorCapture;
}

/** Bind the retained work to its previous base before using the shared rebase path. */
export async function prepareStagingRecovery(
  task: HostTask,
  architecture: Architecture,
  issue: string,
  signal: AbortSignal,
) {
  const recovery = task.config.stagingRecovery!;
  if (issue !== recovery.publication.issue)
    throw new Error('Staging recovery requires the original work issue');
  const history = task.observations<{ baseRevision?: string; stagingRecovery?: StagingRecovery }>();
  const last = history.findLast(({ baseRevision }) => baseRevision)?.baseRevision;
  if (last && last !== recovery.prior.revision && last === task.capture.source.revision)
    return task.setupWorkspace(issue, signal);
  await observeRecoveryHead(task, recovery, signal);
  if (last !== recovery.prior.revision)
    throw new Error('Staging recovery cannot prove the original worktree baseline');
  if (!history.some((event) => isDeepStrictEqual(event.stagingRecovery, recovery)))
    task.note({ stagingRecovery: recovery });
  task.capture = task.config.capture = architecture.capture(task.capture.source.root, last);
  await task.setupWorkspace(issue, signal);
  await refreshStagingRecovery(task, architecture, signal);
}

/** Rebase again after scoped repair, while the exact approved staging head remains current. */
export async function refreshStagingRecovery(
  task: HostTask,
  architecture: Architecture,
  signal: AbortSignal,
) {
  const recovery = task.config.stagingRecovery;
  if (!recovery || task.config.capture.source.revision !== recovery.prior.revision) return;
  await observeRecoveryHead(task, recovery, signal);
  await refreshPreparedStaging(
    task,
    architecture,
    {
      expected: recovery.prior.revision,
      revision: recovery.revision,
    },
    signal,
  );
}

async function observeRecoveryHead(task: HostTask, recovery: StagingRecovery, signal: AbortSignal) {
  if (
    (await taskRepository(task, signal).remoteHead(recovery.publication.target)) !==
    recovery.revision
  )
    throw new Error(
      'Staging moved after Retry was authorized. The original checkpoint is still retained.',
    );
}

/** Require the retained root under the original receipt before recording a transition. */
export function originalRecovery(journal: Journal, recovery?: StagingRecovery) {
  return (
    !recovery ||
    (journal.retained &&
      journal.stagingReceipt === recovery.receipt &&
      journal.taskID === recovery.execution)
  );
}
