import { candidateAuthority } from './guide-checks.js';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  check,
  checkCommand,
  CheckCommandUnavailable,
  ownerTestInapplicability,
  type CheckResult,
} from './check.js';
import { checkInput, reusableCheck } from './check-cache.js';
import { CheckDependencies } from './dependencies.js';
import type { HostTask } from './index.js';
import type { CheckScope } from './check.js';
import { runStackCheck } from './test-stack.js';

export type CheckContext = Pick<
  HostTask,
  'artifact' | 'capture' | 'config' | 'note' | 'observations' | 'worktree'
>;

/** Candidate checks use admitted operations even if the candidate updates the catalog. */
export function candidateContext(task: HostTask): CheckContext {
  const capture = candidateAuthority(task);
  if (task.capture === capture) return task;
  return {
    capture,
    config: task.config,
    worktree: task.worktree,
    artifact: task.artifact.bind(task),
    note: task.note.bind(task),
    observations: task.observations.bind(task),
  };
}

/** Validate authority, prepare actual inputs, then reuse or execute the same declared check. */
export async function runCheck(
  task: CheckContext,
  id: string,
  signal: AbortSignal,
  scope?: CheckScope,
) {
  signal.throwIfAborted();
  const worktree = task.worktree;
  if (!worktree) throw new Error('No task worktree is available for checks');
  const unavailable = unavailableCommand(task, id, worktree, scope);
  if (unavailable) return unavailableOperation(task, id, worktree, unavailable, scope);
  const applicable = !ownerTestInapplicability(task.capture, worktree, id, scope?.owner);
  const command = checkCommand(task.capture, worktree, id, scope?.owner, scope?.activity);
  if (command.stack && applicable) {
    const result = await runStackCheck(task, id, command, task.artifact(`${id}.log`), signal);
    task.note({ check: result, scope });
    return result;
  }
  return localCheck(task, id, applicable, signal, scope);
}

/** Prepare and reuse only checks whose results come from the ordinary Host overlay. */
async function localCheck(
  task: CheckContext,
  id: string,
  applicable: boolean,
  signal: AbortSignal,
  scope?: CheckScope,
) {
  const environment =
    applicable && existsSync(join(task.worktree!, 'package.json'))
      ? new CheckDependencies(task)
      : undefined;
  const failure = await environment?.prepare(signal);
  if (failure) return prerequisiteFailure(task, id, failure, scope);
  const dependencies = environment?.directory;
  const input = checkInput(task, id, scope, dependencies);
  const reused = reusableCheck(task.observations(), input);
  if (reused) {
    task.note({ check: reused, scope, checkInput: input, reusedFrom: reused.log });
    return reused;
  }
  return executeCheck(task, id, signal, scope, input, dependencies);
}

/** Record unavailable captured operation evidence without claiming a process ran. */
function unavailableOperation(
  task: CheckContext,
  id: string,
  cwd: string,
  reason: string,
  scope?: CheckScope,
): CheckResult {
  const log = task.artifact('unavailable-check.log');
  writeFileSync(log, `Required operation unavailable: ${reason}\n`, { mode: 0o600, flag: 'wx' });
  const check = { id, command: '', args: [], cwd, status: null, reason, durationMs: 0, log };
  task.note({ check, scope });
  return check;
}

/** Keep unavailable commands distinct from unrelated resolver or ownership errors. */
function unavailableCommand(task: CheckContext, id: string, worktree: string, scope?: CheckScope) {
  if (!Object.hasOwn(task.capture.operations, id)) return `Unknown operation: ${id}`;
  try {
    checkCommand(task.capture, worktree, id, scope?.owner, scope?.activity);
  } catch (error) {
    if (!(error instanceof CheckCommandUnavailable)) throw error;
    return error.message;
  }
}

/** Report the actual prerequisite command and ensure it cannot satisfy an expected failing test. */
function prerequisiteFailure(
  task: CheckContext,
  id: string,
  failure: CheckResult,
  scope?: CheckScope,
): CheckResult {
  const result: CheckResult = {
    ...failure,
    id,
    prerequisite: 'dependencies',
    reason: `Dependency prerequisite failed; requested check ${id} did not run. See ${failure.log}`,
  };
  task.note({ check: result, scope });
  return result;
}

/** Record only checks that actually reached their declared command. */
async function executeCheck(
  task: CheckContext,
  id: string,
  signal: AbortSignal,
  scope?: CheckScope,
  input?: string,
  dependencies?: string,
) {
  const log = task.artifact(`${id}.log`);
  const result = await check(
    task.capture,
    task.worktree!,
    task.config.common,
    id,
    scope?.owner,
    log,
    signal,
    dependencies,
    scope?.activity,
  );
  task.note({ check: result, scope, checkInput: input });
  return result;
}
