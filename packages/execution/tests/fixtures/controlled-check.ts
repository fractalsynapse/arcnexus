import assert from 'node:assert/strict';
import type { HostTask } from '../../src/index.js';
import { git } from '../../src/git.js';
import type { CommandObservation } from '../../src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { latestCommand } from '../../../verification/src/index.js';

type CheckResult = Awaited<ReturnType<HostTask['check']>>;
type CheckState = Pick<CheckResult, 'status' | 'diagnostic' | 'providerFailure'>;
/** Resolve current command data and retain the controlled process observation with its complete log. */
export function controlledCheck(
  task: HostTask,
  id: string,
  scope: Parameters<HostTask['check']>[2],
  environment: string,
  state: CheckState,
  checks: CheckResult[],
) {
  const { capture, worktree } = task;
  const grants = scope
    ? capture.inspect(scope.owner, scope.activity).grants
    : capture.inspectChecks('acceptance');
  assert(grants.shell.verification.includes(id));
  const inputs = {
    source: git(worktree!, 'write-tree'),
    authority: capture.source.revision,
    parser: grants.bash,
    dependencies: environment,
    runtime: 'fixture',
    scripts: 'none',
    services: 'none',
  };
  const request = { command: id, inputs, cwd: '/workspace' };
  return replay(task, request) ?? record(task, request, state, checks);
}

function replay(task: HostTask, request: Parameters<typeof latestCommand>[0]) {
  const history = task.observations<{ command?: CommandObservation; check?: CheckResult }>();
  const reused = latestCommand(
    request,
    history.flatMap(({ command }) => (command ? [command] : [])),
  );
  if (reused) {
    const check = history.find((event) => event.command?.log === reused.log)!.check!;
    task.note({ check, reusedFrom: check.log });
    return check;
  }
}

/** Control process output while retaining the exact inputs and immutable log. */
function record(
  task: HostTask,
  request: Pick<CommandObservation, 'command' | 'inputs' | 'cwd'>,
  state: CheckState,
  checks: CheckResult[],
) {
  const { command: id, cwd, inputs } = request;
  const [command, ...args] = id.split(' ');
  const text =
    'Controlled check: ' + JSON.stringify({ command, args, inputs, result: state }) + '\n';
  const log = task.store('check.log', text);
  const observation = { cwd, log, inputs, durationMs: 1 };
  const result: CheckResult = {
    id,
    command: command!,
    args,
    ...observation,
    ...state,
  };
  const event: CommandObservation = {
    ...observation,
    command: id,
    digest: textDigest(text),
    ...state,
    status: state.status === 'not-applicable' ? null : state.status,
  };
  checks.push(result);
  task.note({ check: result, command: event });
  return result;
}
