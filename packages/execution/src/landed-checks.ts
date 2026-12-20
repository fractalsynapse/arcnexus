import { runStage } from './project-tools.js';
import { taskCommands } from './task-commands.js';
import { taskRepository } from './repository.js';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  Architecture,
  landedOperations,
  type Capture,
  type LandedCheckPolicy,
} from '../../architecture/src/index.js';
import { guideChecks } from './guide-checks.js';
import { git } from './git.js';
import type { HostTask } from './index.js';
import type { CheckContext } from './run-check.js';

/** Retain the exact observed Git commit without moving any local or remote branch. */
export async function retainCommit(task: HostTask, commit: string, signal: AbortSignal) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid check commit');
  const { root } = task.config.capture.source;
  try {
    git(root, 'cat-file', '-e', `${commit}^{commit}`);
  } catch {
    await taskRepository(task, signal).retainRevision(root, commit);
  }
  if (git(root, 'rev-parse', `${commit}^{commit}`) !== commit)
    throw new Error('The exact check commit is unavailable');
  return root;
}

/** Resolve policy at the reviewed staging parent so a candidate cannot choose its own checks. */
export async function stagingAuthority(
  task: HostTask,
  parent: string,
  signal: AbortSignal,
  tree?: string,
) {
  const authority = await landedCheckAuthority(task, parent, signal, 'staging');
  const guide = tree && guideChecks(task, authority, tree);
  if (!guide) return authority;
  const inspectChecks: Capture['inspectChecks'] = (stage) =>
    authority.inspectChecks(stage === 'staging' ? 'guide' : stage);
  return { ...authority, inspectChecks };
}

/** Load the immutable policy citation selected by the trusted delivery caller. */
export async function landedCheckAuthority(
  task: HostTask,
  revision: string,
  signal: AbortSignal,
  policy: LandedCheckPolicy,
) {
  const root = await retainCommit(task, revision, signal);
  const current = task.config.capture;
  const capture =
    current.source.revision === revision ? current : new Architecture().capture(root, revision);
  landedOperations(capture, policy);
  return capture;
}

/** Run captured commands against the exact landed commit in a detached Host checkout. */
export async function verifyLandedChecks(
  task: HostTask,
  capture: Capture,
  commit: string,
  signal: AbortSignal,
  policy: LandedCheckPolicy = 'staging',
) {
  task.journal.assertWriter();
  signal.throwIfAborted();
  const ids = landedOperations(capture, policy);
  if (!ids.length) return [];
  const root = await retainCommit(task, commit, signal);
  return inCheckCheckout(task, root, commit, policy, async (worktree) => {
    const context = landedContext(task, capture, commit, worktree, policy);
    const runtime = await taskCommands(task, context, capture.inspectChecks(policy), signal);
    return runStage(capture, policy, { worktree, signal, ...runtime });
  });
}

/** Run a trusted check in a receipt-owned detached checkout, including on cleanup after failure. */
export async function inCheckCheckout<T>(
  task: HostTask,
  root: string,
  commit: string,
  purpose: 'checkpoint' | LandedCheckPolicy,
  run: (worktree: string) => Promise<T>,
) {
  const worktree = checkCheckout(task, purpose);
  removeCheckout(root, worktree);
  try {
    git(root, 'worktree', 'add', '--detach', worktree, commit);
    return await run(worktree);
  } finally {
    removeCheckout(root, worktree);
  }
}

/** Reuse one receipt-owned path so a retry can clean an interrupted detached checkout. */
function checkCheckout(task: HostTask, policy: 'checkpoint' | LandedCheckPolicy) {
  const directory = join(task.config.storage, policy + '-checkouts');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (realpathSync(directory) !== directory)
    throw new Error(policy + ' checkout storage is an alias');
  return join(directory, task.taskID);
}

function removeCheckout(root: string, worktree: string) {
  if (!existsSync(worktree)) return;
  if (
    realpathSync(worktree) !== worktree ||
    git(worktree, 'rev-parse', '--show-toplevel') !== worktree ||
    git(worktree, 'branch', '--show-current')
  )
    throw new Error('Retained check checkout changed');
  git(root, 'worktree', 'remove', '--force', worktree);
}

/** Preserve staged evidence separately from the already accepted engineering checks. */
function landedContext(
  task: HostTask,
  capture: Capture,
  commit: string,
  worktree: string,
  policy: LandedCheckPolicy,
): CheckContext {
  const key = policy === 'staging' ? 'stagingCheck' : 'productionCheck';
  type Observation<T> = {
    [name in typeof key]?: { commit: string; authority: string; observation: T };
  };
  const authority = capture.source.revision;
  return {
    capture,
    worktree,
    config: task.config,
    artifact: (name) => task.artifact(`${policy}-${name}`),
    note: (observation) => task.note({ [key]: { commit, authority, observation } }),
    observations: <T>() =>
      task
        .observations<Observation<T>>()
        .flatMap(({ [key]: check }) =>
          check?.commit === commit && check.authority === authority ? [check.observation] : [],
        ),
  };
}
