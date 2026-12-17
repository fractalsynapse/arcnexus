import { writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import {
  activityActor,
  assertOperationCategory,
  isReadOnlyOperation,
  operationID,
  resolveOperation,
  type Capture,
  type ActivityAuthority,
} from '../../architecture/src/index.js';
import { hasOwnerTestSuites } from '../../foundation/src/index.js';
import { execute, nextDescriptor } from './process.js';
import { scriptInvocation } from './bash.js';
import type { ProjectScript } from './project-scripts.js';
import { checkMounts } from './check-sandbox.js';
import { capturedMembers, qualityObservation } from './quality-observation.js';
import type { QualityScope } from '../../foundation/src/index.js';
export { checkEnvironment } from './check-sandbox.js';
export { checkMatches } from '../../foundation/src/index.js';

export const confinedExitPolicy = '--json-status-fd';

export interface CheckScope<Activity extends string = string> {
  owner: string;
  activity: Activity;
  expected?: 'pass' | 'fail';
}

export interface CheckResult {
  id: string;
  status: number | null | 'not-applicable';
  reason?: string;
  diagnostic?: string;
  selection?: QualityScope;
  prerequisite?: 'dependencies';
  serviceCwd?: string;
  providerFailure?: 'test-stack';
  source?: string;
  images?: Record<string, string>;
  command: string;
  args: string[];
  cwd: string;
  durationMs: number;
  log: string;
}

/** Record inapplicability or run the captured operation in a networkless overlay. */
export async function check(
  capture: Capture,
  worktree: string,
  common: string,
  id: string,
  owner: string | undefined,
  log: string,
  signal: AbortSignal,
  dependencies = join(capture.source.root, 'node_modules'),
  activity?: string,
): Promise<CheckResult> {
  signal.throwIfAborted();
  const { executable, args, cwd, stack } = checkCommand(capture, worktree, id, owner, activity);
  const parameters = { id, command: executable, args, cwd, log };
  const reason = ownerTestInapplicability(capture, worktree, id, owner);
  if (reason) {
    writeFileSync(log, `Not applicable: ${reason}\n`, { mode: 0o600, flag: 'wx' });
    return { ...parameters, status: 'not-applicable', reason, durationMs: 0 };
  }
  if (stack) throw new Error('Compose checks require a task-bound provider');
  const input = { worktree, common, dependencies, executable, args, cwd, log, signal };
  const { stdout, stderr: _stderr, ...observed } = await runConfinedCheck(input);
  const result = { ...parameters, ...observed };
  return result.diagnostic ? result : qualityObservation(capture, worktree, owner, result, stdout);
}

type ConfinedCheck = {
  script?: ProjectScript;
  inventory?: string;
  worktree: string;
  common?: string;
  dependencies?: string;
  executable: string;
  args: string[];
  cwd: string;
  log: string;
  signal: AbortSignal;
};

type ConfinedResult = Pick<CheckResult, 'durationMs' | 'diagnostic'> & {
  status: number | null;
  stdout: string;
  stderr: string;
};

async function checkInvocation(input: ConfinedCheck) {
  const { worktree, common, dependencies, executable, args, cwd, script, signal } = input;
  if (script) return scriptInvocation(worktree, signal, script, args);
  const mounts = checkMounts(worktree, common, dependencies);
  if (input.inventory) mounts.push('--ro-bind', input.inventory, join(cwd, '.git'));
  return { invocation: [...mounts, '--chdir', cwd, '--', executable, ...args], inputs: [] };
}

/** Require an exit from the executed check rather than Bubblewrap's launcher. */
export async function runConfinedCheck(input: ConfinedCheck): Promise<ConfinedResult> {
  const start = performance.now();
  const { invocation, inputs } = await checkInvocation(input);
  const args = [confinedExitPolicy, String(nextDescriptor(inputs)), ...invocation];
  const { status, stdout, stderr, statusPipe } = await execute('/usr/bin/bwrap', args, {
    cwd: input.worktree,
    log: input.log,
    signal: input.signal,
    captureStatusPipe: true,
    descriptorInputs: inputs,
  });
  const output = { durationMs: Math.round(performance.now() - start), stdout, stderr };
  return confirmedCheckExit(status, statusPipe)
    ? { status, ...output }
    : {
        status: null,
        ...output,
        diagnostic: 'Check sandbox ended without a confirmed check exit.',
      };
}

/** Bubblewrap omits the terminal exit record when sandbox setup or executable launch fails. */
function confirmedCheckExit(status: number | null, records = '') {
  if (status === null) return false;
  try {
    const [child, exit, ...other] = records
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    return (
      other.length === 0 &&
      typeof child?.['child-pid'] === 'number' &&
      exit?.['exit-code'] === status
    );
  } catch {
    return false;
  }
}

/** Probe the resolved executable inside the same filesystem and PATH used by operation checks. */
export async function validateCheckExecutable<Log extends string | undefined>(
  command: Pick<ReturnType<typeof checkCommand>, 'executable' | 'cwd'>,
  worktree: string,
  common: string | undefined,
  dependencies: string | undefined,
  log: Log,
  signal: AbortSignal,
) {
  const args = [
    ...checkMounts(worktree, common, dependencies),
    '--chdir',
    command.cwd,
    '--',
    '/usr/bin/sh',
    '-ec',
    'executable=$(command -v -- "$1") && test -f "$executable" && test -x "$executable"',
    'operation-availability',
    command.executable,
  ];
  const result = await execute('/usr/bin/bwrap', args, { cwd: worktree, log, signal });
  return { ...result, command: '/usr/bin/bwrap', args, cwd: worktree, log };
}

/** Check the captured prerequisite only for optional, owner-scoped operations. */
export function ownerTestInapplicability(
  capture: Capture,
  worktree: string,
  id: string,
  owner?: string,
): string | undefined {
  if (
    !owner ||
    capture.operations[id]?.applicability !== 'owner-test-suites' ||
    capture.project.checks?.acceptance.includes(id)
  )
    return;
  return missingSuites(capture, worktree, owner);
}

export function missingSuites(
  capture: Capture | ActivityAuthority,
  worktree: string,
  owner: string,
) {
  if (!hasOwnerTestSuites(worktree, owner, capturedMembers(capture)))
    return `No test suites for ${owner} in the current worktree`;
}

/** Produce formatter stdout in the same disposable, networkless overlay as host checks. */
export async function formatContents(
  root: string,
  directory: string,
  common: string,
  path: string,
  input: string,
  log: string,
  signal: AbortSignal,
) {
  const args = [
    ...checkMounts(directory, common, join(root, 'node_modules')),
    '--chdir',
    directory,
    '--',
    '/usr/bin/node',
    './node_modules/prettier/bin/prettier.cjs',
    `--stdin-filepath=${path}`,
  ];
  const result = await execute('/usr/bin/bwrap', args, { cwd: directory, input, log, signal });
  if (result.status !== 0) throw new Error(`Formatter exited ${result.status}; evidence: ${log}`);
  return result.stdout;
}

/** A captured operation cannot provide confined command evidence. */
export class CheckCommandUnavailable extends Error {}

/** Resolve a captured operation and owner-dependent arguments in the sealed workspace. */
export function checkCommand(
  capture: Capture,
  worktree: string,
  id: string,
  owner?: string,
  activity?: string,
) {
  const operation = resolveOperation(capture, id, owner, activity);
  if (!operation.command)
    throw new CheckCommandUnavailable(`Unavailable confined operation: ${id}`);
  if (operation.network !== false) throw new Error(`Unavailable confined operation: ${id}`);
  if (
    owner &&
    activity &&
    activityActor(capture.project, { component: owner, activity }) !== 'steward'
  )
    assertAssessmentCheck(capture, owner, activity, id, operation);
  const args = operation.args;
  const cwd = resolve(worktree, operation.cwd ?? '.');
  if (isAbsolute(operation.cwd ?? '.') || (cwd !== worktree && !cwd.startsWith(worktree + sep)))
    throw new Error(`Operation working directory escapes the worktree: ${id}`);
  return {
    executable: operation.command,
    args,
    cwd,
    parameters: operation.parameterValues,
    stack: resolveStack(operation),
  };
}

/** Resolve service selection only from the captured parameter, never from invocation arguments. */
function resolveStack(operation: ReturnType<typeof resolveOperation>) {
  const stack = operation.testStack;
  if (!stack || !('serviceParameter' in stack)) return stack;
  const service = operation.parameterValues[stack.serviceParameter];
  if (typeof service !== 'string')
    throw new CheckCommandUnavailable(
      `Missing Compose service parameter: ${stack.serviceParameter}`,
    );
  if (!service && stack.action === 'restart')
    throw new CheckCommandUnavailable(`Missing Compose restart service: ${stack.serviceParameter}`);
  return service ? { action: stack.action, service } : undefined;
}

/** Enforce the bound assessment capability before automatic or model-requested execution. */
function assertAssessmentCheck(
  capture: Capture,
  owner: string,
  activity: string,
  id: string,
  operation: ReturnType<typeof resolveOperation>,
) {
  const binding = capture.components[owner]?.activities[activity];
  const profile = binding?.profile && capture.profiles[binding.profile];
  if (
    !profile ||
    !isReadOnlyOperation(operation) ||
    !binding.operations.some((entry) => operationID(entry) === id)
  )
    throw new Error(`Operation ${id} is unavailable for ${owner}/${activity}`);
  assertOperationCategory(operation, profile);
}
