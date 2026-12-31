import { AsyncLocalStorage } from 'node:async_hooks';
import { serviceScope } from './contribution-context.js';
import type { Broker } from '../../service/src/index.js';
import { shellSignal } from './mcp.js';
import { stackServiceName } from '../../foundation/src/runtime-image.js';
import type { resolveCapabilities } from '../../architecture/src/index.js';
import type { CommandService } from './command-channel.js';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { providerRequest } from './provider-request.js';
import { basename, dirname, join, relative } from 'node:path';
import { stackProgress, stackObservation, type StackRequest } from './test-stack-protocol.js';
import { git } from './git.js';
import { UnavailableCheck, type CheckResult } from './check.js';
import type { HostTask } from './index.js';

type StackShell = ReturnType<typeof resolveCapabilities>['shell'];
interface StackCheck {
  worktree?: string;
  config: Pick<HostTask['config'], 'storage' | 'testStackSocket' | 'composeRunner'>;
  capture?: HostTask['capture'];
  expectedSource?: string;
}
type ManagedStack = StackCheck & Pick<HostTask, 'artifact' | 'note'>;
type Command = Pick<CheckResult, 'args' | 'cwd'> & {
  executable: string;
  stack:
    | Omit<Extract<StackRequest, { action: 'verify' }>, 'command' | 'source'>
    | { action: 'up' | 'logs' | 'status' | 'down' }
    | { action: 'exec' | 'restart' | 'rebuild'; service: string };
};

/** Verify the trusted provider binding before adopting a Compose operation. */
export async function probeTestStack(socket: string | undefined, signal: AbortSignal) {
  if (!socket) throw new Error('The admitted provider has no configured Compose test stack');
  const result = await sendStack(socket, { action: 'status' }, signal);
  if (result.status !== 0) throw new Error(result.diagnostic ?? result.output);
  return result;
}

/** Send a captured operation to the provider with the current checked worktree as input. */
export async function runStackCheck(
  task: StackCheck,
  id: string,
  command: Command,
  log: string,
  signal: AbortSignal,
): Promise<CheckResult> {
  const start = performance.now();
  const { executable, args, cwd } = command;
  let streamed = false;
  const { output, ...observed } = await observeStack(task, command, signal, (chunk) => {
    appendFileSync(log, chunk, { mode: 0o600, flag: streamed ? 'a' : 'wx' });
    streamed = true;
  });
  const transcript =
    streamed && observed.status === null && !output ? readFileSync(log, 'utf8') : output;
  writeFileSync(log, transcript + (observed.diagnostic ? '\n' + observed.diagnostic + '\n' : ''), {
    mode: 0o600,
    flag: streamed ? 'w' : 'wx',
  });
  return {
    ...observed,
    id,
    command: executable,
    args,
    cwd,
    log,
    durationMs: performance.now() - start,
  };
}

/** Keep infrastructure failures distinct from the declared command's exit. */
async function observeStack(
  task: StackCheck,
  command: Command,
  signal: AbortSignal,
  append: (chunk: string) => void,
) {
  let identity: Pick<CheckResult, 'source' | 'images' | 'serviceCwd'> | undefined;
  try {
    const result = await withSnapshot(task, command, signal, (frame) => {
      const value = stackProgress.parse(frame);
      if (typeof value === 'string') {
        append(value);
      } else identity = value;
    });
    signal.throwIfAborted();
    return result.status === null ? { ...identity, ...result } : result;
  } catch (error) {
    return {
      ...identity,
      status: null,
      output: '',
      diagnostic: signal.aborted
        ? 'Verification interrupted: ' + String(signal.reason)
        : String(error),
    };
  }
}

async function withSnapshot(
  task: StackCheck,
  command: Command,
  signal: AbortSignal,
  progress: (frame: unknown) => void,
) {
  const { storage, testStackSocket } = task.config;
  const stack = command.stack!;
  let directory: string | undefined;
  try {
    if (!testStackSocket)
      throw new Error('The admitted provider has no configured Compose test stack');
    if (!task.worktree) throw new Error('A Compose test stack requires a prepared worktree');
    if (stack.action !== 'verify' && stack.action !== 'up' && !('service' in stack))
      return await sendStack(testStackSocket, { action: stack.action }, signal);
    directory = mkdtempSync(join(storage, 'stack-source-'));
    const source = writeSnapshot(task.worktree, directory, true);
    if (task.expectedSource !== undefined && source.digest !== task.expectedSource)
      throw new Error('Compose snapshot changed since Shell admission');
    const input = sourcedOperation(task.worktree, command, source);
    return await sendStack(testStackSocket, input, signal, progress);
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}

/** Resolve the captured command within the service's workspace. */
function sourcedOperation(
  worktree: string,
  command: Command,
  source: Extract<StackRequest, { action: 'up' }>['source'],
): StackRequest {
  const stack = command.stack!;
  if (stack.action === 'verify')
    return { ...stack, source, command: [command.executable, ...command.args].join(' ') };
  if (!('service' in stack)) return { action: 'up', source };
  if (stack.action !== 'exec') return { action: stack.action, service: stack.service, source };
  return {
    action: 'exec',
    source,
    service: stack.service,
    executable: command.executable,
    args: command.args,
    cwd: relative(worktree, command.cwd),
  };
}

/** Export only Git-visible candidate bytes. The provider receives no .git or ignored environment. */
export function writeSnapshot(worktree: string, directory: string, shared = false) {
  const digest = snapshotDigest(worktree, directory);
  if (shared) chmodSync(directory, 0o755);
  return { directory: basename(directory), digest };
}

export function snapshotDigest(worktree: string, directory?: string) {
  const digest = createHash('sha256');
  const selected = git(worktree, 'ls-files', '-z', '--cached', '--others', '--exclude-standard');
  for (const path of [...new Set(selected.split('\0').filter(Boolean))].sort()) {
    const source = join(worktree, path);
    if (!existsSync(source) && !lstatMissingLink(source)) continue;
    const stat = lstatSync(source);
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(source) !== source)
      throw new Error('Unsafe Compose snapshot input: ' + path);
    const bytes = readFileSync(source);
    const mode = stat.mode & 0o111 ? 0o755 : 0o644;
    digest.update(JSON.stringify([path, mode, bytes.length])).update(bytes);
    if (!directory) continue;
    const destination = join(directory, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { mode, flag: 'wx' });
  }
  return digest.digest('hex');
}

/** Disallow a dangling alias while allowing tracked paths removed by a checked edit. */
function lstatMissingLink(path: string) {
  return Boolean(lstatSync(path, { throwIfNoEntry: false }));
}

async function sendStack(
  socketPath: string,
  input: StackRequest,
  signal: AbortSignal,
  progress?: (frame: unknown) => void,
) {
  const milestone = serviceScope();
  const payload = milestone ? { milestone, operation: input } : input;
  return stackObservation.parse(await providerRequest(socketPath, payload, signal, progress));
}

async function observeServices(
  socket: string,
  request: Extract<Parameters<Broker>[0], { services: string[] }>,
  signal: AbortSignal,
) {
  const result = await sendStack(
    socket,
    { action: 'observe', kind: request.action, services: request.services },
    signal,
  );
  return { status: result.status, stdout: result.output, stderr: result.diagnostic ?? '' };
}

/** Keep Compose control data on the trusted side of the activity endpoint. */
export function serviceBroker(
  task: ManagedStack | undefined,
  lifetime: AbortSignal,
): Broker | undefined {
  const socket = task?.config.testStackSocket;
  const cwd = task?.worktree;
  if (!task || !socket || !cwd || !serviceScope()) return;
  return AsyncLocalStorage.bind<Broker>(async (request) => {
    const signal = shellSignal(lifetime);
    signal.throwIfAborted();
    if ('services' in request) return observeServices(socket, request, signal);
    const { action, service } = request;
    const executable = request.action === 'exec' ? request.executable : action;
    const args = request.action === 'exec' ? request.args : [];
    const check = await runStackCheck(
      task,
      'service ' + action + ' ' + service,
      { executable, args, cwd, stack: { action, service } },
      task.artifact('compose.log'),
      signal,
    );
    task.note({ check });
    return {
      status: check.status,
      stdout: readFileSync(check.log, 'utf8'),
      stderr: check.diagnostic ?? '',
    };
  });
}

/** Provide lifecycle clients bound to the Host receipt. No client can select a socket or service. */
export function stackCommands(shell: StackShell, signal: AbortSignal, task?: ManagedStack) {
  const services = new Map<string, CommandService>();
  if (!shell.commands.some((command) => command.split(' ')[0] === 'arc-stack')) return services;
  if (!task?.config.testStackSocket) throw new Error('No managed Compose provider');
  const cwd = task.worktree;
  if (!cwd) throw new Error('A managed stack needs a prepared worktree');
  const bind = (stack: NonNullable<Command['stack']>) => {
    const name = 'arc-stack ' + stack.action;
    if (!shell.commands.includes(name)) return;
    services.set(name, async (args) => {
      signal.throwIfAborted();
      if (args.length === 1 && ['-h', '--help'].includes(args[0]!))
        return { status: 0, stdout: name + ' (receipt-local)\n', stderr: '' };
      if (args.length) throw new Error('Unexpected arguments for ' + name);
      const command = { executable: 'arc-stack', args: [stack.action], cwd, stack };
      const check = await runStackCheck(task, name, command, task.artifact('compose.log'), signal);
      task.note({ check });
      const stdout = readFileSync(check.log, 'utf8');
      if (typeof check.status !== 'number') throw new Error(stdout || 'Missing Compose result');
      return { status: check.status, stdout, stderr: '' };
    });
  };
  for (const action of ['up', 'logs', 'status', 'down'] as const) bind({ action });
  if (shell.restartService)
    bind({ action: 'restart', service: stackServiceName.parse(shell.restartService) });
  return services;
}

export function assemblyExit(result: Awaited<ReturnType<typeof runStackCheck>>) {
  const { status, durationMs, diagnostic, providerFailure, log } = result;
  if (status === 'not-applicable') throw new UnavailableCheck('Missing assembly result');
  return {
    status,
    durationMs,
    diagnostic,
    providerFailure,
    stdout: readFileSync(log, 'utf8'),
    stderr: '',
  };
}

/** Start or retire only the bound milestone stack and retain its lifecycle evidence. */
export async function manageServices(task: HostTask, signal: AbortSignal, action: 'up' | 'down') {
  const cwd = task.worktree;
  const scope = serviceScope();
  if (!cwd || !scope) throw Error('Missing milestone service binding');
  const prepared = await runStackCheck(
    task,
    'development services',
    { executable: 'arc-stack', args: [action], cwd, stack: { action } },
    task.artifact(action === 'up' ? 'provision.log' : 'teardown.log'),
    signal,
  );
  const evidence = { scope, action, ...prepared };
  task.note(
    action === 'up' ? { developmentServices: evidence } : { developmentServicesStopped: evidence },
  );
  signal.throwIfAborted();
  if (prepared.status !== 0)
    throw Error('Development environment unavailable: ' + readFileSync(prepared.log, 'utf8'));
}
