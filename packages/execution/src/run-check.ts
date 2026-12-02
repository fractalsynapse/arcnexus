import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  check,
  checkCommand,
  CheckCommandUnavailable,
  ownerTestInapplicability,
  type CheckResult,
} from './check.js';
import { checkInput, reusableCheck, type CheckObservation } from './check-cache.js';
import { CheckDependencies } from './dependencies.js';
import type { HostTask } from './index.js';
import type { CheckScope } from './check.js';

export type CheckContext = Pick<
  HostTask,
  'artifact' | 'capture' | 'config' | 'note' | 'observations' | 'worktree'
>;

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
  const environment =
    applicable && existsSync(join(worktree, 'package.json'))
      ? new CheckDependencies(task)
      : undefined;
  const failure = await environment?.prepare(signal);
  if (failure) return prerequisiteFailure(task, id, failure, scope);
  const dependencies = environment?.directory;
  const input = checkInput(task, id, scope, dependencies);
  const reused = reusableCheck(task.observations(), input);
  if (reused) {
    if (alreadyRevalidated(task, scope, input, reused)) return reused;
    return recordCheck(task, reused, scope, input, reused.log);
  }
  return executeCheck(task, id, signal, scope, input, dependencies);
}

/** Keep the first revalidation proof in each attempt when later paths check the same inputs. */
function alreadyRevalidated(
  task: CheckContext,
  scope: CheckScope | undefined,
  input: string | undefined,
  result: CheckResult,
) {
  return (
    scope?.activityVerification?.mode === 'revalidation' &&
    task
      .observations<CheckObservation>('current')
      .some(
        ({ activityVerification, checkInput, check }) =>
          activityVerification?.mode === 'revalidation' &&
          checkInput === input &&
          check?.log === result.log,
      )
  );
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
  return recordCheck(task, check, scope);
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
  return recordCheck(task, result, scope);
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
  return recordCheck(task, result, scope, input);
}

/** Attribute Host verification without changing the scope used by evidence and cache consumers. */
function recordCheck(
  task: CheckContext,
  check: CheckResult,
  scope?: CheckScope,
  checkInput?: string,
  reusedFrom?: string,
) {
  const { activityVerification, checkOrigin, ...selected } = scope ?? {};
  task.note({
    check,
    scope: scope && selected,
    activityVerification,
    checkOrigin,
    checkInput,
    reusedFrom,
  });
  return check;
}
