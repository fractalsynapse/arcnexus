import { candidateAuthority, guideChecks } from './guide-checks.js';
import { git } from './git.js';
import { DependencyFailure, taskCommands } from './task-commands.js';
import { runSelectedCheck } from './project-tools.js';
import type { CommandObservation } from './command-checks.js';
import type { HostTask } from './index.js';
import { UnavailableCheck, checkResult, type CheckScope, type CheckResult } from './check.js';
export type CheckContext = Pick<
  HostTask,
  'artifact' | 'capture' | 'config' | 'note' | 'observations' | 'worktree'
>;

/** Candidate checks use admitted commands even if the candidate updates the catalog. */
export function candidateContext(task: HostTask, capture = candidateAuthority(task)): CheckContext {
  if (task.capture === capture) return task;
  return {
    capture,
    config: task.config,
    worktree: task.worktree,
    artifact: task.artifact.bind(task),
    note: task.note.bind(task),
    observations: task.observations.bind(task),
  };
}

/** Select a single exact command without turning a prefix or an optional check into acceptance. */
function select(task: HostTask, context: CheckContext, id: string, scope?: CheckScope) {
  const { capture, worktree } = context;
  const stage = () => {
    const tree = git(worktree!, 'write-tree');
    if (!guideChecks(task, capture, tree)) return 'acceptance';
    if (git(worktree!, 'ls-files', '-z', '--modified', '--others', '--exclude-standard'))
      throw new Error('Unstaged input outside the captured guide tree');
    return 'guide';
  };
  const selected = scope ? capture.inspectVerification(scope.owner, scope.activity) : undefined;
  const grants = selected
    ? { ...selected.grants, scripts: selected.scripts }
    : capture.inspectChecks(stage());
  const { shell } = grants;
  if (!shell.verification.includes(id) && !(scope && shell.optionalChecks?.includes(id)))
    throw new Error('Unavailable verification command: ' + id);
  if (
    scope?.regression &&
    (scope.activity !== 'testing' || scope.expected !== 'fail' || shell.verification.includes(id))
  )
    throw new Error('Only optional Testing commands may establish a regression');
  return { ...grants, shell: { ...shell, verification: [id], optionalChecks: [] } };
}

/** Revalidate the exact snapshot before using any retained Host observation. */
export async function runCheck(
  task: HostTask,
  id: string,
  signal: AbortSignal,
  scope?: CheckScope,
): Promise<CheckResult> {
  signal.throwIfAborted();
  const context = scope ? task : candidateContext(task);
  const worktree = context.worktree;
  if (!worktree) throw new Error('Missing verification workspace');
  const grants = select(task, context, id, scope);
  if (scope?.regression) task.note({ regressionIntent: { id, scope } });
  const runtime = await taskCommands(task, context, grants, signal).catch((error) =>
    prerequisiteResult(error, task, id, signal, scope),
  );
  if ('id' in runtime) return runtime;
  const { latestCommand } = await import('../../verification/src/index.js');
  const history = task
    .observations<{ command?: CommandObservation }>()
    .flatMap(({ command }) => (command?.inputs ? [command] : []));
  const result = await runSelectedCheck(
    context.capture,
    grants,
    { ...runtime, worktree, signal },
    (required) => (scope?.expected === 'fail' ? undefined : latestCommand(required, history)),
    scope?.regression,
  ).catch((error) => prerequisiteResult(error, task, id, signal, scope));
  return Array.isArray(result) ? recordCheck(task, signal, id, result[0], history, scope) : result;
}

async function recordCheck(
  task: HostTask,
  signal: AbortSignal,
  id: string,
  event: CommandObservation | undefined,
  history: CommandObservation[],
  scope?: CheckScope,
) {
  signal.throwIfAborted();
  task.journal.assertWriter();
  if (!event || event.command !== id) throw new Error('Missing command observation: ' + id);
  const check = checkResult(event);
  if (
    scope?.expected === 'fail' &&
    typeof check.status === 'number' &&
    check.status > 0 &&
    !check.diagnostic
  ) {
    const { confirmedRegression } = await import('../../verification/src/index.js');
    const regression = confirmedRegression(event, scope.regression, history);
    if (regression) check.regression = regression;
    else
      check.diagnostic =
        'Expected assertion was not confirmed by the original prediction and complete test report';
  }
  const reusedFrom = history.includes(event) ? event.log : undefined;
  recordProof(task, check, scope, reusedFrom);
  return check;
}

function prerequisiteResult(
  error: unknown,
  task: HostTask,
  id: string,
  signal: AbortSignal,
  scope?: CheckScope,
) {
  if (!(error instanceof DependencyFailure || error instanceof UnavailableCheck)) throw error;
  signal.throwIfAborted();
  task.journal.assertWriter();
  const check: CheckResult =
    error instanceof UnavailableCheck
      ? unavailable(task, id, error.message)
      : {
          ...error.result,
          id,
          prerequisite: 'dependencies',
          reason: `Dependency prerequisite failed; requested check ${id} did not run. See ${error.result.log}`,
        };
  if (error instanceof DependencyFailure) task.retainArtifact(check.log);
  recordProof(task, check, scope);
  return check;
}

function unavailable(task: HostTask, id: string, diagnostic: string) {
  const [command, ...args] = id.split(' ');
  const log = task.store('unavailable.log', diagnostic);
  return {
    id,
    command: command!,
    args,
    status: null,
    cwd: task.worktree!,
    durationMs: 0,
    diagnostic,
    log,
  };
}

/** Attribute Host checks without folding tool calls into the activity gate. */
function recordProof(task: HostTask, check: CheckResult, scope?: CheckScope, reusedFrom?: string) {
  const { activityVerification, checkOrigin, ...selected } = scope ?? {};
  if (
    reusedFrom &&
    activityVerification &&
    task
      .observations<{
        activityVerification?: CheckScope['activityVerification'];
        scope?: CheckScope;
        check?: CheckResult;
      }>('current')
      .some(
        (e) =>
          e.activityVerification &&
          e.activityVerification.milestone === activityVerification.milestone &&
          e.scope?.owner === scope?.owner &&
          e.scope?.activity === scope?.activity &&
          e.scope?.expected === scope?.expected &&
          e.check?.id === check.id &&
          e.check.log === reusedFrom,
      )
  )
    return;
  task.note({ check, scope: scope && selected, activityVerification, checkOrigin, reusedFrom });
}
