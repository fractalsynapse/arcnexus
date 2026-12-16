import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { resolveCapabilities } from '../../architecture/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import type { CommandService } from './command-channel.js';
import { runStackCheck } from './test-stack.js';
import { guestWorkspace } from './check-sandbox.js';
import { runConfinedCheck, validateCheckExecutable } from './check.js';

const keys = [
  'source',
  'authority',
  'dependencies',
  'runtime',
  'parser',
  'scripts',
  'services',
] as const;
type Inputs = Record<(typeof keys)[number], string>;

/** Partial runtime, scope or source identities never establish evidence equivalence. */
export function completeInputs(inputs: Inputs) {
  return keys.every((key) => typeof inputs?.[key] === 'string' && inputs[key].trim());
}
interface CheckRuntime {
  workspace: string;
  dependencies?: string;
  stack?: Parameters<typeof runStackCheck>[0];
  signal: AbortSignal;
  inputs: (command: string) => Inputs;
  expected?: (command: string) => CommandObservation['expected'];
  log: () => string;
  retain: (event: CommandObservation) => void;
}
export interface CommandObservation {
  command: string;
  cwd: string;
  inputs: Inputs;
  expected?: { intent: string; assertion: string; status: number };
  stack?: { service: string; source: string; images: Record<string, string> };
  status: number | null;
  durationMs: number;
  log: string;
  digest: string;
  diagnostic?: string;
}

type Grants = ReturnType<typeof resolveCapabilities>;

function checkList({ verification, optionalChecks = [] }: Grants['shell']) {
  return [...verification, ...optionalChecks];
}

/** Check the actual guest PATH before exposing clients, without starting candidate code. */
export async function admitChecks({ shell }: Grants, runtime: CheckRuntime) {
  const { workspace, dependencies, signal } = runtime;
  const local = checkList(shell).filter((name) => !Object.hasOwn(shell.checkServices ?? {}, name));
  for (const executable of new Set(local.map((command) => command.split(' ')[0]!))) {
    const result = await validateCheckExecutable(
      { executable, cwd: guestWorkspace },
      workspace,
      undefined,
      dependencies,
      undefined,
      signal,
    );
    signal.throwIfAborted();
    if (result.status !== 0)
      throw new Error('Unavailable check executable: ' + executable + ' ' + result.stderr);
  }
}

/** Derive the allowed argv from captured requirements, never from the proposed invocation. */
export function commandChecks(grants: Grants, runtime: CheckRuntime) {
  const services = new Map<string, CommandService>();
  const { commands, checkServices } = grants.shell;
  const targets = new Map(Object.entries(checkServices ?? {}));
  const permitted = checkList(grants.shell);
  if (checkServices && (!runtime.stack?.config.testStackSocket || !runtime.stack.worktree))
    throw new Error('Missing receipt Compose provider for managed checks');
  if (existsSync(join(runtime.workspace, '.git')))
    throw new Error('Checks require an exported snapshot');
  const unresolved = new Set(permitted);
  for (const prefix of commands) {
    const allowed = permitted.filter(
      (command) => command === prefix || command.startsWith(prefix + ' '),
    );
    if (!allowed.length) continue;
    for (const command of allowed) unresolved.delete(command);
    services.set(prefix, async (args) => {
      const argv = [...prefix.split(/\s+/), ...args];
      const command = allowed.find((item) => isDeepStrictEqual(item.split(' '), argv));
      if (!command) throw new Error('Arguments differ from the captured verification command');
      return observe(runtime, command, targets.get(command));
    });
  }
  if (unresolved.size)
    throw new Error('Unavailable verification commands: ' + [...unresolved].join(', '));
  return services;
}

/** Only the trusted process exit and retained log may satisfy the Host's checklist. */
async function observe(runtime: CheckRuntime, command: string, service?: string) {
  const { workspace: worktree, dependencies, signal } = runtime;
  const cwd = service ? '' : guestWorkspace;
  const capture = () => ({
    inputs: runtime.inputs(command),
    expected: runtime.expected?.(command),
  });
  const policy = structuredClone(capture());
  const [executable, ...args] = command.split(' ');
  const log = runtime.log();
  const request = { worktree, cwd, dependencies, signal, executable: executable!, args, log };
  const start = performance.now();
  const result = await runCheck(request, runtime.stack, service).catch((error) => {
    const durationMs = performance.now() - start;
    const diagnostic = signal.aborted ? 'Verification interrupted' : String(error);
    const digest = existsSync(log) ? textDigest(readFileSync(log, 'utf8')) : '';
    runtime.retain({ command, cwd, ...policy, log, digest, status: null, durationMs, diagnostic });
    throw error;
  });
  const { stdout, stderr, ...exit } = result;
  const digest = textDigest(readFileSync(log, 'utf8'));
  const diagnostic = isDeepStrictEqual(policy, capture())
    ? exit.diagnostic
    : 'Check inputs changed during execution';
  runtime.retain({ command, cwd, ...policy, log, digest, ...exit, diagnostic });
  if (diagnostic || result.status === null) throw new Error(diagnostic ?? 'Missing command exit');
  return { stdout, stderr, status: result.status };
}

/** Use the same receipt provider as the lifecycle commands. Never retry a service check locally. */
async function runCheck(
  request: Parameters<typeof runConfinedCheck>[0],
  task: CheckRuntime['stack'],
  service?: string,
) {
  if (!service) return runConfinedCheck(request);
  if (!task?.worktree) throw new Error('Missing managed check worktree');
  const { executable, args, log, signal } = request;
  const command = {
    executable,
    args,
    cwd: task.worktree,
    stack: { action: 'exec' as const, service },
  };
  const result = await runStackCheck(task, [executable, ...args].join(' '), command, log, signal);
  return managedExit(result, service);
}

/** A confirmed service exit needs the provider's workdir and immutable image evidence. */
function managedExit(result: Awaited<ReturnType<typeof runStackCheck>>, service: string) {
  const { source, images, status, durationMs, diagnostic, serviceCwd, log } = result;
  const stdout = readFileSync(log, 'utf8');
  if (
    typeof status !== 'number' ||
    !serviceCwd ||
    !source ||
    !images?.[service] ||
    result.providerFailure
  )
    return {
      stdout,
      stderr: '',
      status: null,
      durationMs,
      diagnostic: diagnostic ?? 'Incomplete Compose evidence',
    };
  return {
    stdout,
    stderr: '',
    status,
    durationMs,
    diagnostic,
    cwd: serviceCwd,
    stack: { service, source, images },
  };
}
