import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { team } from '../../team/src/index.js';
import {
  activityActor,
  assertOperationCategory,
  isReadOnlyOperation,
  operationID,
  resolveOperation,
  type Capture,
} from '../../architecture/src/index.js';
import { hasOwnerTestSuites } from '../../foundation/src/index.js';
import { execute } from './process.js';
import { checkMounts } from './check-sandbox.js';
import { qualityObservation } from './quality-observation.js';
import type { QualityScope } from '../../foundation/src/index.js';
export { checkEnvironment } from './check-sandbox.js';
export { checkMatches } from '../../foundation/src/index.js';

export const confinedExitPolicy = '--json-status-fd';
export const postgresCheckRuntime =
  '/usr/local/lib/arcnexus/dist/packages/execution/src/check-postgres.js';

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
  const {
    executable,
    args,
    cwd,
    parameters: configured,
  } = checkCommand(capture, worktree, id, owner, activity);
  const parameters = { id, command: executable, args, cwd, log };
  const reason = ownerTestInapplicability(capture, worktree, id, owner);
  if (reason) {
    writeFileSync(log, `Not applicable: ${reason}\n`, { mode: 0o600, flag: 'wx' });
    return { ...parameters, status: 'not-applicable', reason, durationMs: 0 };
  }
  const postgres = id === 'owner-tests' && configured['disposable-postgresql'] === true;
  const input = { worktree, common, dependencies, executable, args, cwd, log, signal, postgres };
  const { stdout, ...observed } = await runConfinedCheck(input);
  const result = { ...parameters, ...observed };
  return result.diagnostic ? result : qualityObservation(capture, worktree, owner, result, stdout);
}

type ConfinedCheck = {
  worktree: string;
  common: string;
  dependencies: string;
  executable: string;
  args: string[];
  cwd: string;
  log: string;
  signal: AbortSignal;
  postgres: boolean;
};

/** Require an exit from the executed check rather than Bubblewrap's launcher. */
async function runConfinedCheck(input: ConfinedCheck) {
  const { worktree, log, signal, postgres } = input;
  const start = performance.now();
  const marker = postgres && 'ArcNexus PostgreSQL check exit ' + randomUUID();
  const invocation = confinedInvocation(input, marker);
  const { status, stdout, statusPipe } = await execute('/usr/bin/bwrap', invocation, {
    cwd: worktree,
    log,
    signal,
    captureStatusPipe: true,
  });
  const durationMs = Math.round(performance.now() - start);
  if (marker && !stdout.split('\n').includes(marker + ' ' + status))
    return {
      status: null,
      durationMs,
      stdout,
      diagnostic: 'Disposable PostgreSQL did not return a confirmed check exit.',
    };
  return confirmedCheckExit(status, statusPipe)
    ? { status, durationMs, stdout }
    : {
        status: null,
        durationMs,
        stdout,
        diagnostic: 'Check sandbox ended without a confirmed check exit.',
      };
}

/** Wrap only captured PostgreSQL checks inside the existing check sandbox. */
function confinedInvocation(input: ConfinedCheck, marker: string | false) {
  const { worktree, common, dependencies, executable, args, cwd } = input;
  const sandbox = checkMounts(worktree, common, dependencies);
  const command = marker
    ? ['/usr/bin/node', postgresCheckRuntime, marker, executable, ...args]
    : [executable, ...args];
  if (marker) sandbox.push('--ro-bind', '/etc/passwd', '/etc/passwd');
  return [confinedExitPolicy, '3', ...sandbox, '--chdir', cwd, '--', ...command];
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
export async function validateCheckExecutable(
  command: ReturnType<typeof checkCommand>,
  worktree: string,
  common: string,
  dependencies: string,
  log: string,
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
  if (!hasOwnerTestSuites(worktree, owner, team.list(capture.components)))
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
  return { executable: operation.command, args, cwd, parameters: operation.parameterValues };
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
