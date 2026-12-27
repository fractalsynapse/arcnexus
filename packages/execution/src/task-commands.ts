import { verificationAttempt } from './verification-attempt.js';
import { isDeepStrictEqual } from 'node:util';
import { deployedSupervision, type Supervision } from './test-stack-protocol.js';
import { privateCheck } from './postgresql.js';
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

type Grants = ReturnType<Capture['inspect']>['grants'] & { supervisedStage?: string };

/** Prepare dependencies for local checks and bind inputs independently of agent arguments. */
export async function taskCommands(
  task: HostTask,
  context: CheckContext,
  grants: Grants,
  signal: AbortSignal,
  selection?: ActivitySelection,
  scope?: { owner: string; activity: string },
  baseline = false,
) {
  const { worktree } = context;
  if (!worktree) throw new Error('Missing verification workspace');
  const { shell } = grants;
  const commands = [...shell.verification, ...(shell.optionalChecks ?? [])];
  if (selection) commands.push(...(shell.diagnostics ?? []));
  if (!commands.length) return { stack: commandStack(context, worktree) };
  if (!context.config.runtime) throw new UnavailableCheck('Missing admitted runtime identity');
  const dependencies = localDependencies(context, commands, shell, worktree);
  const prepare = () => prepareDependencies(dependencies, signal);
  const options = { dependencies, selection, baseline, position: scope, signal };
  const local = task.builds.bind(
    context.capture.project.capabilities.buildOutput,
    context.note.bind(context),
  );
  const checks = { local, ...(await commandEvidence(task, context, grants, options)) };
  return {
    stack: commandStack(context, worktree),
    checks: selection ? { ...checks, prepare } : { ...checks, dependencies: await prepare() },
  };
}

type EvidenceOptions = {
  baseline: boolean;
  dependencies?: CheckDependencies;
  selection?: ActivitySelection;
  position?: import('./check.js').CheckScope;
  signal: AbortSignal;
};

async function commandEvidence(
  task: HostTask,
  context: CheckContext,
  grants: Grants,
  options: EvidenceOptions,
) {
  const { dependencies, selection, position } = options;
  const scope = selection && interactiveScope(selection);
  const hosted = !selection && !position && context.config.testStackSocket;
  const assembly = hosted ? process.env.ARC_HOST_ASSEMBLY_COMMAND : undefined;
  const target =
    scope ??
    position ??
    (grants.supervisedStage ? { owner: 'project', activity: grants.supervisedStage } : undefined);
  const supervision = bindSupervision(grants, target, position?.regression !== undefined);
  const inputs = commandInputs(context, grants, dependencies);
  if (options.baseline) inputs.services = textDigest(JSON.stringify(['baseline', inputs.services]));
  const binding = { inputs, target, baseline: options.baseline, expected: position ?? null };
  return {
    attempt: (command: string, log: string) =>
      verificationAttempt(task, { ...binding, command }, log),
    supervision,
    privateDatabase: await privateCheck(task, grants.shell, target, options.baseline),
    assembly,
    inputs: (command: string) =>
      verificationInputs(inputs, command, assembly, supervision.get(command)),
    log: () => context.artifact('command.log'),
    retain: (command: CommandObservation) => retainCommand(task, context, command, scope, options),
  };
}

/** Require agreement between the captured declaration and trusted deployment. */
function bindSupervision(
  { shell, supervisedStage }: Grants,
  target: { owner: string; activity: string } | undefined,
  regression: boolean,
) {
  const bound = new Map<string, Supervision>();
  if (!shell.supervisedChecks?.length) return bound;
  const approved = deployedSupervision();
  for (const command of shell.supervisedChecks) {
    if (!shell.verification.includes(command) && !shell.optionalChecks?.includes(command)) continue;
    if (!target) throw new UnavailableCheck('Missing supervised check scope');
    const optional = regression || shell.optionalChecks?.includes(command);
    const binding: Supervision = {
      owner: target.owner,
      activity: target.activity,
      mode: supervisedStage ? 'project' : optional ? 'regression' : 'required',
      ...(shell.postgresqlChecks?.includes(command) ? { fixture: 'postgresql' } : {}),
    };
    if (!approved.some((entry) => isDeepStrictEqual(entry, { ...binding, command })))
      throw new UnavailableCheck('Unapproved supervised verification: ' + command);
    bound.set(command, binding);
  }
  return bound;
}

function commandInputs(
  { capture, config }: CheckContext,
  grants: Grants,
  dependencies?: CheckDependencies,
) {
  return {
    source: capture.source.revision,
    authority: capture.source.revision,
    runtime: JSON.stringify(config.runtime),
    parser: grants.bash,
    scripts: 'none',
    dependencies: dependencies?.key ?? 'none',
    services: textDigest(JSON.stringify(grants.shell.checkServices ?? {})),
  };
}

/** Journal an interactive correction before the new observation resolves the pending check. */
function retainCommand(
  task: HostTask,
  context: CheckContext,
  command: CommandObservation,
  scope: ReturnType<typeof interactiveScope> | undefined,
  options: Parameters<typeof commandEvidence>[3],
) {
  task.retainArtifact(command.log);
  if (!scope && options.signal.aborted && command.status === null)
    return context.note({
      command,
      check: checkResult(command),
      scope: options.position,
    });
  if (!scope || command.diagnosticOnly) return context.note({ command });
  const check = checkResult(command);
  const repair = expectationRepair(task, check.id, scope, check);
  if (repair) context.note(repair);
  context.note({ command, check, scope });
}

export function commandStack(context: CheckContext, worktree: string) {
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

function localDependencies(
  context: CheckContext,
  commands: string[],
  shell: Grants['shell'],
  worktree: string,
) {
  const local = commands.some((command) => !Object.hasOwn(shell.checkServices ?? {}, command));
  return local && existsSync(join(worktree, 'package.json'))
    ? new CheckDependencies(context)
    : undefined;
}
async function prepareDependencies(
  dependencies: CheckDependencies | undefined,
  signal: AbortSignal,
) {
  const failure = await dependencies?.prepare(signal);
  if (failure) throw new DependencyFailure(failure);
  return dependencies?.directory;
}

function verificationInputs<T extends { services: string }>(
  inputs: T,
  command: string,
  assembly: string | undefined,
  binding?: Supervision,
) {
  if (!binding && command !== assembly) return inputs;
  const route = binding ? ['supervised', command, binding] : ['assembly', command];
  return {
    ...inputs,
    services: textDigest(JSON.stringify([inputs.services, ...route])),
  };
}
