import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { textDigest } from '../../foundation/src/index.js';
import type { Capture, ActivitySelection } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import { expectationRepair } from './steward-check.js';
import { CheckDependencies } from './dependencies.js';
import type { CheckContext } from './run-check.js';
import type { CommandObservation } from './command-checks.js';

import { UnavailableCheck, checkResult, type CheckResult } from './check.js';

/** Preserve the actual installation result separately from a command that never ran. */
export class DependencyFailure extends Error {
  /** Retain the prerequisite command and log for caller correction. */
  constructor(readonly result: CheckResult) {
    super('Check dependency preparation failed: ' + result.log);
  }
}

type Grants = ReturnType<Capture['inspect']>['grants'];

/** Prepare dependencies for local checks and bind inputs independently of agent arguments. */
export async function taskCommands(
  task: HostTask,
  context: CheckContext,
  grants: Grants,
  signal: AbortSignal,
  selection?: ActivitySelection,
) {
  const { config, worktree } = context;
  if (!worktree) throw new Error('Missing verification workspace');
  const stack = commandStack(context, worktree);
  const { shell } = grants;
  const commands = [...shell.verification, ...(shell.optionalChecks ?? [])];
  if (!commands.length) return { stack };
  if (!config.runtime) throw new UnavailableCheck('Missing admitted runtime identity');
  const local = commands.some((command) => !Object.hasOwn(shell.checkServices ?? {}, command));
  const dependencies =
    local && existsSync(join(worktree, 'package.json'))
      ? new CheckDependencies(context)
      : undefined;
  const prepare = async () => {
    const failure = await dependencies?.prepare(signal);
    if (failure) throw new DependencyFailure(failure);
    return dependencies?.directory;
  };
  const checks = commandEvidence(task, context, grants, dependencies, selection);
  return {
    stack,
    checks: selection ? { ...checks, prepare } : { ...checks, dependencies: await prepare() },
  };
}

function commandEvidence(
  task: HostTask,
  context: CheckContext,
  grants: Grants,
  dependencies?: CheckDependencies,
  selection?: ActivitySelection,
) {
  const { capture, config } = context;
  const scope = selection && interactiveScope(selection);
  const inputs = {
    source: capture.source.revision,
    authority: capture.source.revision,
    runtime: JSON.stringify(config.runtime),
    parser: grants.bash,
    scripts: 'none',
    dependencies: dependencies?.key ?? 'none',
    services: textDigest(JSON.stringify(grants.shell.checkServices ?? {})),
  };
  return {
    inputs: () => inputs,
    log: () => context.artifact('command.log'),
    retain: (command: CommandObservation) => retainCommand(task, context, command, scope),
  };
}

/** Journal an interactive correction before the new observation resolves the pending check. */
function retainCommand(
  task: HostTask,
  context: CheckContext,
  command: CommandObservation,
  scope?: ReturnType<typeof interactiveScope>,
) {
  task.retainArtifact(command.log);
  if (!scope) return context.note({ command });
  const check = checkResult(command);
  const repair = expectationRepair(task, check.id, scope, check);
  if (repair) context.note(repair);
  context.note({ command, check, scope });
}

function commandStack(context: CheckContext, worktree: string) {
  return {
    worktree,
    config: context.config,
    artifact: context.artifact.bind(context),
    note: context.note.bind(context),
  };
}

function interactiveScope({ component: owner, activity }: ActivitySelection) {
  return { owner, activity, expected: 'pass' } as const;
}
