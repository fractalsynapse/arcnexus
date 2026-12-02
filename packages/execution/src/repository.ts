import {
  bareRepositoryPath,
  bareWorkRefs,
  packWorkCheckpoint,
  type GitWorkCheckpoint,
  githubWorkTracker,
  journalWorkTracker,
  journalChangeReview,
  type ChangeReview,
  type CollaborationServices,
  type WorkRefs,
  type CollaborationJournal,
} from '../../collaboration/src/index.js';
import type { HostTask } from './index.js';

/** Route work refs through the repository transport without requiring a tracking or review provider. */
export function taskRepository(task: HostTask, signal: AbortSignal): WorkRefs {
  task.journal.assertWriter();
  const { capture, base } = task.config;
  const { remote } = capture.source;
  const protectedBranch = capture.project.delivery?.protectedBranch ?? 'main';
  const dispatch = task.journal.parallelPublication
    ? (worktree: string, checkpoint: GitWorkCheckpoint) =>
        publishWork(task, worktree, checkpoint, signal)
    : undefined;
  const binding = task.config.collaboration?.workRepository;
  if (binding) return binding(remote, signal, { staging: base, protectedBranch, dispatch });
  return bareRepositoryPath(remote)
    ? bareWorkRefs(remote, base, protectedBranch, signal, dispatch)
    : task.provider(signal);
}

async function publishWork(
  task: HostTask,
  worktree: string,
  checkpoint: GitWorkCheckpoint,
  signal: AbortSignal,
) {
  const publish = task.config.workCheckpoint;
  if (!publish) throw new Error('The hosted bare Git work publisher is unavailable');
  const pack = await packWorkCheckpoint(worktree, checkpoint, signal);
  task.note({ gitWorkCheckpoint: checkpoint });
  await publish({ checkpoint, pack, run: task.journal.run }, signal);
}

/** Bind a work tracking service to this trusted task and its retained observations. */
export function taskWorkTracker(
  task: HostTask,
  signal: AbortSignal,
  binding?: CollaborationServices['workTracker'],
) {
  const { remote } = task.capture.source;
  const selected = binding ?? task.config.collaboration?.workTracker;
  if (selected) return selected(remote, signal, taskCollaborationScope(task, signal));
  if (bareRepositoryPath(remote)) return journalWorkTracker(taskCollaborationJournal(task));
  return githubWorkTracker(task.provider(signal));
}

/** Bind change review to the same project and logical task as its work refs. */
export function taskReview(
  task: HostTask,
  signal: AbortSignal,
  binding?: CollaborationServices['reviewProvider'],
): ChangeReview {
  const { remote } = task.capture.source;
  const selected = binding ?? task.config.collaboration?.reviewProvider;
  if (selected) return selected(remote, signal, taskCollaborationScope(task, signal));
  if (bareRepositoryPath(remote))
    return journalChangeReview(taskCollaborationJournal(task), taskRepository(task, signal));
  return task.provider(signal);
}

export function taskCollaborationScope(task: HostTask, signal: AbortSignal) {
  return {
    journal: taskCollaborationJournal(task),
    repository: () => taskRepository(task, signal),
  };
}

export function taskCollaborationJournal(task: HostTask): CollaborationJournal {
  return {
    run: task.journal.run,
    events: () => task.observations(),
    record: (event) => task.note(event),
  };
}
