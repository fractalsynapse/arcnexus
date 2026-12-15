import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { release } from 'node:os';
import { checkCommand, checkEnvironment, confinedExitPolicy, type CheckResult } from './check.js';
import { git } from './git.js';
import type { CheckContext } from './run-check.js';
import type { CheckScope } from './check.js';

export interface CheckObservation {
  check?: CheckResult;
  scope?: CheckScope;
  checkInput?: string;
}

/** Validate the captured command before identifying a clean, reproducible check input. */
export function checkInput(
  task: CheckContext,
  id: string,
  scope?: CheckScope,
  dependencies?: string,
) {
  const worktree = task.worktree!;
  const command = checkCommand(task.capture, worktree, id, scope?.owner, scope?.activity);
  if (command.stack) return;
  const revision = cleanRevision(worktree);
  if (!revision) return;
  const operation = task.capture.operations[id];
  const shared =
    operation?.category === 'build' &&
    operation.reuseOwnerBuild === true &&
    scope?.expected !== 'fail' &&
    scope?.owner !== task.capture.project.verifier?.component;
  const input = {
    revision,
    authority: task.capture.source.revision,
    id,
    operation: task.capture.operations[id],
    args: command.args,
    parameters: command.parameters,
    cwd: relative(worktree, command.cwd),
    scope: [scope?.owner, shared ? null : scope?.activity, scope?.expected ?? 'pass'],
    environment: environmentIdentity(task, command.executable, command.cwd, dependencies),
  };
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

/** Return the latest actual observation for unchanged validated inputs, retaining failures as failures. */
export function reusableCheck(events: readonly unknown[], input?: string) {
  if (!input) return;
  const latest = (events as readonly CheckObservation[]).findLast(
    ({ checkInput }) => checkInput === input,
  )?.check;
  if (latest && typeof latest.status === 'number' && existsSync(latest.log)) return latest;
}

/** Ignore setup-event names; identify actual committed inputs and refuse uncertain dirty state. */
function cleanRevision(worktree: string) {
  try {
    if (git(worktree, 'status', '--porcelain', '--untracked-files=all', '--ignored')) return;
    return git(worktree, 'rev-parse', 'HEAD');
  } catch {
    return;
  }
}

/** Include the confined environment, installed dependencies and relevant host tool identities. */
function environmentIdentity(
  task: CheckContext,
  executable: string,
  cwd: string,
  dependencies?: string,
) {
  const file = executable.includes('/')
    ? resolve(cwd, executable)
    : checkEnvironment.PATH.split(':')
        .map((path) => join(path, executable))
        .find(existsSync);
  const local = file && (file === task.worktree || file.startsWith(task.worktree! + sep));
  const modules = dependencies ?? join(task.capture.source.root, 'node_modules');
  const lock = join(modules, '.package-lock.json');
  return {
    ...(task.config.runtime && { runtime: task.config.runtime }),
    node: process.versions,
    kernel: release(),
    confinement: checkEnvironment,
    confinedExitPolicy,
    executable: local ? relative(task.worktree!, file!) : fileIdentity(file),
    nodeExecutable: fileIdentity(process.execPath),
    sandbox: fileIdentity('/usr/bin/bwrap'),
    browserAssets: fileIdentity(checkEnvironment.PLAYWRIGHT_BROWSERS_PATH),
    preparation: preparedInput(dependencies),
    dependencies: existsSync(lock)
      ? createHash('sha256').update(readFileSync(lock)).digest('hex')
      : null,
  };
}

/** Detect replacement of a host executable without retaining executable bytes or environment secrets. */
export function fileIdentity(file?: string) {
  if (!file || !isAbsolute(file) || !existsSync(file)) return null;
  const path = realpathSync(file);
  const { dev, ino, size, mtimeMs } = statSync(path);
  return { path, dev, ino, size, mtimeMs };
}

/** Bind evidence to the host's exact prepared inputs in addition to npm's installed lock. */
function preparedInput(dependencies?: string) {
  if (!dependencies) return null;
  const receipt = join(dirname(dependencies), 'prepared.json');
  return existsSync(receipt) ? JSON.parse(readFileSync(receipt, 'utf8')).input : null;
}
