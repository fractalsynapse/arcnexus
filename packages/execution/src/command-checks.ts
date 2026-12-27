import { requiredCheckAssignment } from '../../coordination/src/index.js';
import {
  inventoryInputs,
  withInventory,
  type RepositoryInventory,
  type CheckInventory,
} from './check-inventory.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { workflowNames, type resolveCapabilities } from '../../architecture/src/index.js';
import { digest as contentDigest } from './edits.js';
import type { CommandService } from './command-channel.js';
import { assemblyExit, runStackCheck } from './test-stack.js';
import { confinedBash } from './bash.js';
import type { ProjectScript } from './project-scripts.js';
import { guestWorkspace } from './check-sandbox.js';
import { qualityEvidence, matchesSelection } from './quality-observation.js';
import {
  UnavailableCheck,
  missingSuites,
  runConfinedCheck,
  validateCheckExecutable,
} from './check.js';

/** Hash retained bytes before decoding so distinct diagnostics cannot collapse to the same text. */
export function logDigest(path: string) {
  return contentDigest(readFileSync(path));
}

export function retainedCommand(event: CommandObservation) {
  const { inputs, log, digest, selection, diagnosticOnly } = event;
  if (diagnosticOnly) return false;
  const bytes = readFileSync(log);
  if (contentDigest(bytes) !== digest) return false;
  const { scope } = inputs;
  if (!scope || scope.applicability === 'owner-test-suites') return !selection;
  return matchesSelection(scope.owner, scope.applicability, selection, bytes);
}

const keys = [
  'source',
  'authority',
  'dependencies',
  'runtime',
  'parser',
  'scripts',
  'services',
] as const;
type Scope = NonNullable<Grants['shell']['checkScopes']>[string];
type Inputs = {
  postgresql?: import('../../coordination/src/index.js').RequiredCheckAssignment;
} & Record<(typeof keys)[number], string> & { inventory?: string; scope?: Scope };

/** Partial runtime, scope or source identities never establish evidence equivalence. */
export function completeInputs(inputs: Inputs) {
  return (
    (!inputs?.postgresql || requiredCheckAssignment.safeParse(inputs.postgresql).success) &&
    keys.every((key) => typeof inputs?.[key] === 'string' && inputs[key].trim())
  );
}
interface CheckRuntime {
  attempt?: (command: string, log: string) => string;
  assembly?: string;
  supervision?: ReadonlyMap<string, import('./test-stack-protocol.js').Supervision>;
  privateDatabase?: Map<string, import('./postgresql.js').PrivateCheck>;
  availableExecutables?: Set<string>;
  availability?: (result: Awaited<ReturnType<typeof validateCheckExecutable>>) => void;
  repository?: RepositoryInventory;
  workspace: string;
  dependencies?: string;
  prepare?: () => Promise<string | undefined>;
  stack?: Parameters<typeof runStackCheck>[0];
  signal: AbortSignal;
  inputs: (command: string) => Inputs;
  expected?: (command: string) => CommandObservation['expected'];
  log: () => string;
  retain: (event: CommandObservation) => void;
}
export interface CommandObservation extends ReturnType<typeof qualityEvidence> {
  diagnosticOnly?: true;
  contribution?: import('../../coordination/src/index.js').RequiredCheckResult;
  command: string;
  cwd: string;
  inputs: Inputs;
  expected?: { intent: string; assertion: string; status: number };
  providerFailure?: 'test-stack';
  stack?: { service: string; source: string; images: Record<string, string> };
  status: number | null;
  durationMs: number;
  log: string;
  digest: string;
  diagnostic?: string;
}

type Grants = ReturnType<typeof resolveCapabilities> & { scripts?: readonly ProjectScript[] };

function approvedScript(grants: Grants, executable: string) {
  if (!grants.shell.scripts.includes(executable)) return;
  const script = grants.scripts?.find(({ name }) => name === executable);
  if (!script) throw new Error('Missing approved script: ' + executable);
  return script;
}

function checkList({ verification, optionalChecks = [] }: Grants['shell']) {
  return [...verification, ...optionalChecks];
}

/** Check the actual guest PATH before exposing clients, without starting candidate code. */
export async function admitChecks(grants: Grants, runtime: CheckRuntime) {
  const { shell, bash: version } = grants;
  const { workspace, signal } = runtime;
  const local = checkList(shell).filter((name) => !Object.hasOwn(shell.checkServices ?? {}, name));
  for (const [executable, command] of new Map(
    local.map((command) => [command.split(' ')[0]!, command]),
  )) {
    const script = approvedScript(grants, executable);
    if (script) {
      await confinedBash({ workspace, signal, version, executables: ['node'], scripts: [script] });
      continue;
    }
    const seen = runtime.availableExecutables;
    const key = seen && JSON.stringify([executable, runtime.dependencies, runtime.inputs(command)]);
    if (key && seen?.has(key)) continue;
    await probeExecutable(runtime, executable);
    if (key) seen?.add(key);
  }
}

async function probeExecutable(runtime: CheckRuntime, executable: string) {
  const { workspace, dependencies, signal, availability } = runtime;
  const log = availability && runtime.log();
  const result = await validateCheckExecutable(
    { executable, cwd: guestWorkspace },
    workspace,
    undefined,
    dependencies,
    log,
    signal,
  );
  availability?.(result);
  signal.throwIfAborted();
  if (result.status !== 0)
    throw new UnavailableCheck(
      ['Unavailable check executable:', executable, result.stderr, log].filter(Boolean).join(' '),
    );
}

/** Derive the allowed argv from captured requirements, never from the proposed invocation. */
export function commandChecks(grants: Grants, runtime: CheckRuntime) {
  const services = new Map<string, CommandService>();
  const { commands, scripts, checkServices } = grants.shell;
  const scopes = new Map(Object.entries(grants.shell.checkScopes ?? {}));
  if (scopes.size && !runtime.repository) throw new Error('Missing scope authority');
  const targets = new Map(Object.entries(checkServices ?? {}));
  const permitted = checkList(grants.shell);
  const inventory = new Set(grants.shell.inventoryChecks);
  if (inventory.size && !runtime.repository) throw new Error('Missing Git inventory provider');
  validateProvider(runtime, grants.shell, permitted);
  const unresolved = new Set(permitted);
  for (const prefix of [...commands, ...scripts]) {
    const allowed = permitted.filter(
      (command) => command === prefix || command.startsWith(prefix + ' '),
    );
    if (!allowed.length) continue;
    for (const command of allowed) unresolved.delete(command);
    const script = approvedScript(grants, prefix);
    services.set(
      prefix,
      bindCheck(runtime, prefix, allowed, { targets, inventory, scopes }, script),
    );
  }
  if (unresolved.size)
    throw new Error('Unavailable verification commands: ' + [...unresolved].join(', '));
  return services;
}

function bindCheck(
  runtime: CheckRuntime,
  prefix: string,
  allowed: string[],
  {
    targets,
    inventory,
    scopes,
  }: { targets: Map<string, string>; inventory: Set<string>; scopes: Map<string, Scope> },
  script?: ProjectScript,
): CommandService {
  const bound = script ? { ...runtime, script: { ...script } } : runtime;
  return async (args) => {
    const argv = [...prefix.split(/\s+/), ...args];
    const command = allowed.find((item) => isDeepStrictEqual(item.split(' '), argv));
    if (!command) throw new Error('Arguments differ from the captured verification command');
    requireHostScope(bound, command);
    const scoped = { ...bound, scope: scopes.get(command) };
    if (bound.prepare && !targets.has(command)) scoped.dependencies = await bound.prepare();
    if (inventory.has(command)) return inventoryCheck(scoped, command);
    return observe(scoped, command, targets.get(command));
  };
}

type ObservationRuntime = CheckRuntime & {
  scope?: Scope;
  inventory?: CheckInventory;
  script?: ProjectScript;
};

function inventoryCheck(runtime: CheckRuntime, command: string) {
  return withInventory(runtime.repository!, runtime.signal, (inventory) =>
    observe({ ...runtime, inventory }, command),
  );
}

/** Derive required inputs separately from the observation retained by the process runner. */
export function commandInputs(grants: Grants, runtime: CheckRuntime, command: string) {
  const script = approvedScript(grants, command.split(' ')[0]!);
  const inventory = grants.shell.inventoryChecks?.includes(command)
    ? inventoryInputs(runtime.repository!).digest
    : undefined;
  const scope = grants.shell.checkScopes?.[command];
  return resolvedInputs({ ...runtime, script, scope }, command, inventory);
}

function capturePolicy(runtime: ObservationRuntime, command: string, current = false) {
  const { inventory } = runtime;
  const digest = current ? inventory?.current() : inventory?.digest;
  return {
    inputs: resolvedInputs(runtime, command, digest),
    expected: runtime.expected?.(command),
  };
}

function resolvedInputs(runtime: ObservationRuntime, command: string, inventory?: string) {
  const inputs = { ...runtime.inputs(command) };
  if (runtime.scope) inputs.scope = runtime.scope;
  else delete inputs.scope;
  if (runtime.script)
    inputs.scripts = contentDigest(JSON.stringify([inputs.scripts, runtime.script]));
  if (inventory) inputs.inventory = inventory;
  else delete inputs.inventory;
  const check = runtime.privateDatabase?.get(command);
  if (check) inputs.postgresql = check.identity(inputs);
  return inputs;
}

function requestFor(runtime: ObservationRuntime, command: string, cwd: string) {
  const { workspace: worktree, dependencies, signal } = runtime;
  const [executable, ...args] = command.split(' ');
  return {
    worktree,
    cwd,
    dependencies,
    signal,
    executable: executable!,
    args,
    log: runtime.log(),
    inventory: runtime.inventory?.directory,
    script: runtime.script,
  };
}

function absentSuites({ scope, repository, workspace }: ObservationRuntime) {
  if (scope?.applicability === 'owner-test-suites')
    return missingSuites(repository!.authority, workspace, scope.owner);
}

function scopeEvidence(
  { scope, repository }: ObservationRuntime,
  status: number | null,
  stdout: string,
) {
  if (!scope) return {};
  return qualityEvidence(
    repository!.authority,
    repository!.worktree,
    scope.owner,
    scope.applicability,
    status,
    stdout,
  );
}

function recordAbsence(
  runtime: ObservationRuntime,
  event: Pick<CommandObservation, 'command' | 'cwd' | 'inputs' | 'expected' | 'log'>,
  start: number,
  reason: string,
) {
  const { log } = event;

  const stdout = 'Not applicable: ' + reason + '\n';
  writeFileSync(log, stdout, { mode: 0o600, flag: 'wx' });
  runtime.retain({
    ...event,
    digest: logDigest(log),
    status: null,
    durationMs: performance.now() - start,
    notApplicable: reason,
  });
  return { stdout, stderr: '', status: 0 };
}

/** Distinguish a recorded service startup failure from an interrupted or rejected request. */
class UnavailableServiceCheck extends Error {}

async function observe(runtime: ObservationRuntime, command: string, service?: string) {
  const cwd = service ? '' : guestWorkspace;
  const policy = structuredClone(capturePolicy(runtime, command));
  const input = requestFor(runtime, command, cwd);
  const { signal, log } = input;
  const start = performance.now();
  const reason = absentSuites(runtime);
  const fact = { command, cwd, ...policy, log };
  if (reason) return recordAbsence(runtime, fact, start, reason);
  const result = await runCheck(input, runtime, service, policy.inputs.postgresql).catch(
    (error) => {
      const durationMs = performance.now() - start;
      const diagnostic = signal.aborted ? 'Verification interrupted' : String(error);
      const digest = existsSync(log) ? logDigest(log) : '';
      runtime.retain({ ...fact, digest, status: null, durationMs, diagnostic });
      throw error;
    },
  );
  const { stdout, stderr, ...exit } = result;
  const evidence = scopeEvidence(runtime, exit.status, stdout);
  const reasonFound = exit.diagnostic ?? evidence.diagnostic;
  const diagnostic = checkDiagnostic(runtime, policy, command, reasonFound);
  const event = { ...fact, digest: logDigest(log), ...exit, ...evidence, diagnostic };
  if (policy.inputs.postgresql) await runtime.privateDatabase!.get(command)!.complete(event);
  runtime.retain(event);
  const managed = service || policy.inputs.postgresql || isolatedCheck(runtime, command);
  if (managed && result.status === null) throw new UnavailableServiceCheck(diagnostic);
  if (diagnostic || result.status === null) throw new Error(diagnostic ?? 'Missing command exit');
  return { stdout, stderr, status: result.status };
}

/** Use the same receipt provider as the lifecycle commands. Never retry a service check locally. */
async function runCheck(
  request: Parameters<typeof runConfinedCheck>[0],
  runtime: CheckRuntime,
  service?: string,
  assignment?: Inputs['postgresql'],
) {
  if (assignment) {
    const check = runtime.privateDatabase?.get(assignment.check.command);
    if (!check || request.script || service)
      throw new UnavailableCheck('Unavailable private PostgreSQL check');
    const managed = runtime.supervision?.has(assignment.check.command);
    return check.execute(
      request,
      assignment,
      managed ? () => runLocalOrManaged(request, runtime, undefined, assignment) : undefined,
    );
  }
  return runLocalOrManaged(request, runtime, service);
}

function isolatedCheck(runtime: CheckRuntime, command: string) {
  return runtime.assembly === command || runtime.supervision?.has(command);
}

async function runLocalOrManaged(
  request: Parameters<typeof runConfinedCheck>[0],
  runtime: CheckRuntime,
  service?: string,
  assignment?: Inputs['postgresql'],
) {
  const { stack: task } = runtime;
  const id = [request.executable, ...request.args].join(' ');
  const supervision = runtime.supervision?.get(id);
  const isolated = isolatedCheck(runtime, id);
  if (isolated && (service || request.script || request.inventory || !request.dependencies))
    throw new UnavailableCheck('Incompatible isolated verification command');
  if (!service && !isolated) return runConfinedCheck(request);
  if (!task?.worktree) throw new Error('Missing managed check worktree');
  const { executable, args, log, signal } = request;
  const stack = service
    ? { action: 'exec' as const, service }
    : {
        action: 'verify' as const,
        attempt: runtime.attempt?.(id, log),
        dependencies: runtime.inputs(id).dependencies,
        supervision,
        assignment,
      };
  const operation = { executable, args, cwd: task.worktree, stack };
  const result = await runStackCheck(task, id, operation, log, signal);
  return service ? managedExit(result, service) : assemblyExit(result);
}

/** A confirmed service exit needs the provider's workdir and immutable image evidence. */
function managedExit(result: Awaited<ReturnType<typeof runStackCheck>>, service: string) {
  const { source, images, status, durationMs, diagnostic, serviceCwd, log } = result;
  const stdout = readFileSync(log, 'utf8');
  const environment =
    serviceCwd && source && images?.[service]
      ? { cwd: serviceCwd, stack: { service, source, images } }
      : undefined;
  if (typeof status !== 'number' || !environment || result.providerFailure)
    return {
      stdout,
      stderr: '',
      status: null,
      durationMs,
      ...environment,
      providerFailure: result.providerFailure,
      diagnostic: diagnostic ?? 'Incomplete Compose evidence',
    };
  return {
    stdout,
    stderr: '',
    status,
    durationMs,
    diagnostic,
    ...environment,
  };
}

function validateProvider(runtime: CheckRuntime, shell: Grants['shell'], permitted: string[]) {
  for (const command of permitted) {
    if (
      Boolean(shell.postgresqlChecks?.includes(command)) !==
      Boolean(runtime.privateDatabase?.has(command))
    )
      throw new UnavailableCheck('Missing or unmatched PostgreSQL provider: ' + command);
  }
  for (const command of permitted) {
    const binding = runtime.supervision?.get(command);
    if (
      Boolean(binding) !== Boolean(shell.supervisedChecks?.includes(command)) ||
      (binding &&
        (!runtime.stack?.config.testStackSocket ||
          !runtime.stack.worktree ||
          Boolean(binding.fixture) !== Boolean(runtime.privateDatabase?.has(command))))
    )
      throw new UnavailableCheck('Missing or unmatched supervised verification: ' + command);
  }
  const managed = permitted.some((command) => Object.hasOwn(shell.checkServices ?? {}, command));
  if (managed && (!runtime.stack?.config.testStackSocket || !runtime.stack.worktree))
    throw new Error('Missing receipt Compose provider for managed checks');
  if (existsSync(join(runtime.workspace, '.git')))
    throw new Error('Checks require an exported snapshot');
}

/** Return recorded unavailable service checks to the Host without granting acceptance. */
export function checkExecutor(
  clients: Map<string, CommandService>,
  events: Map<string, CommandObservation>,
  signal: AbortSignal,
) {
  return async (command: string) => {
    signal.throwIfAborted();
    for (const [prefix, execute] of clients) {
      if (command !== prefix && !command.startsWith(prefix + ' ')) continue;
      try {
        await execute(command.split(' ').slice(prefix.split(' ').length));
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof UnavailableServiceCheck) || events.get(command)?.status !== null)
          throw error;
      }
      const event = events.get(command);
      if (event) return event;
    }
    throw new Error('Missing stage observation: ' + command);
  };
}

function checkDiagnostic(
  runtime: ObservationRuntime,
  policy: ReturnType<typeof capturePolicy>,
  command: string,
  diagnostic?: string,
) {
  try {
    if (!isDeepStrictEqual(policy, capturePolicy(runtime, command, true)))
      diagnostic = 'Check inputs changed during execution';
  } catch (error) {
    diagnostic = 'Unavailable check inputs: ' + String(error);
  }
  return diagnostic;
}

function requireHostScope(bound: CheckRuntime, command: string) {
  const supervised = bound.supervision?.get(command);
  if (
    supervised &&
    (!bound.expected ||
      bound.prepare ||
      (supervised.mode === 'regression') !== Boolean(bound.expected(command)))
  )
    throw new UnavailableCheck(
      supervised.mode === 'regression'
        ? 'Supervised optional Testing requires an exact prediction via ' +
            workflowNames.expect +
            ' --stdin for ' +
            command
        : 'Supervised check requires the exact Host verification scope',
    );
}
