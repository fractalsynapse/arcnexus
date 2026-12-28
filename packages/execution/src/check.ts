import { lstatSync } from 'node:fs';
import type { CommandObservation } from './command-checks.js';
import { join } from 'node:path';
import { type Capture, type ActivityAuthority } from '../../architecture/src/index.js';
import { checkMatches, hasOwnerTestSuites } from '../../foundation/src/index.js';
import { execute, nextDescriptor } from './process.js';
import { scriptInvocation } from './bash.js';
import type { ProjectScript } from './project-scripts.js';
import { checkMounts } from './check-sandbox.js';
import { capturedMembers } from './quality-observation.js';
import type { QualityScope } from '../../foundation/src/index.js';
export const unconfirmedPrediction =
  'Expected assertion was not confirmed by the original prediction and complete test report';
export { checkEnvironment } from './check-sandbox.js';
export { checkMatches };

/** Only the Host's confirmed assertion may close a negative obligation. */
export function verifiedCheck(check: CheckResult, expected: 'pass' | 'fail') {
  if (!checkMatches(check, expected)) return false;
  if (expected === 'pass') return true;
  const proof = check.regression;
  return Boolean(
    proof && proof.status === check.status && proof.intent.trim() && proof.assertion.trim(),
  );
}

export const confinedExitPolicy = '--json-status-fd';

export interface AssertionPrediction {
  intent: string;
  assertion: string;
  status: number;
}

export type ExpectedAssertion = AssertionPrediction & { additional?: AssertionPrediction[] };

export interface CheckScope<Activity extends string = string> {
  owner: string;
  activity: Activity;
  expected?: 'pass' | 'fail';
  activityVerification?: {
    mode: 'completion' | 'revalidation';
    milestone?: string;
    policy?: 'amendment';
  };
  checkOrigin?: 'tool';
  regression?: CommandObservation['expected'];
}

export interface CheckResult {
  predictionReview?: import('../../verification/src/index.js').PredictionReview;
  regression?: CommandObservation['expected'];
  inputs?: import('./command-checks.js').CommandObservation['inputs'];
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

type ConfinedCheck = {
  output?: { path: string; directory: string; readOnly: boolean };
  socket?: string;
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

export function databaseMount(socket: string) {
  return [
    '--tmpfs',
    '/run/arc',
    '--ro-bind',
    socket,
    '/run/arc/.s.PGSQL.5432',
    '--remount-ro',
    '/run/arc',
    '--setenv',
    'PGHOST',
    '/run/arc',
    '--setenv',
    'PGUSER',
    'postgres',
    '--setenv',
    'PGDATABASE',
    'postgres',
    '--setenv',
    'ARC_TEST_DATABASE_URL',
    'postgresql://postgres@localhost/postgres?host=%2Frun%2Farc',
  ];
}

async function checkInvocation(input: ConfinedCheck) {
  const { worktree, common, dependencies, executable, args, cwd, script, signal } = input;
  if (script) return scriptInvocation(worktree, signal, script, args);
  const mounts = checkMounts(worktree, common, dependencies);
  if (input.output) {
    const { directory, path, readOnly } = input.output;
    const destination = join(cwd, directory);
    if (lstatSync(join(worktree, directory), { throwIfNoEntry: false }))
      throw Error('Build output shadows source');
    mounts.push(
      readOnly ? '--ro-bind' : '--bind',
      path,
      destination,
      '--setenv',
      readOnly ? 'ARC_BUILD_INPUT' : 'ARC_BUILD_OUTPUT',
      destination,
    );
  }
  if (input.socket) mounts.push(...databaseMount(input.socket));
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

/** Probe the resolved executable inside the same filesystem and PATH used by captured checks. */
export async function validateCheckExecutable<Log extends string | undefined>(
  command: Pick<ConfinedCheck, 'executable' | 'cwd'>,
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
    'command-availability',
    command.executable,
  ];
  const result = await execute('/usr/bin/bwrap', args, { cwd: worktree, log, signal });
  return { ...result, command: '/usr/bin/bwrap', args, cwd: worktree, log };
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
/** Keep the durable check fields used by review and workflow correction. */
export function checkResult(event: CommandObservation): CheckResult {
  const {
    command: id,
    status,
    notApplicable,
    diagnostic,
    selection,
    cwd,
    log,
    durationMs,
    stack,
  } = event;
  const [command, ...args] = id.split(' ');
  return {
    id,
    inputs: event.inputs,
    ...(event.providerFailure && { providerFailure: event.providerFailure }),
    command: command!,
    args,
    cwd,
    log,
    durationMs,
    ...(selection !== undefined && { selection }),
    ...(diagnostic !== undefined && { diagnostic }),
    ...(stack && { source: stack.source, images: stack.images, serviceCwd: cwd }),
    ...(notApplicable ? { status: 'not-applicable', reason: notApplicable } : { status }),
  };
}

/** A required check cannot start without the admitted execution environment. */
export class UnavailableCheck extends Error {}
