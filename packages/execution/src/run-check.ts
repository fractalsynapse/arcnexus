import { investigation, investigativeCommand } from './diagnostic-check.js';
import { predictionRepair } from './prediction-repair.js';
import { assertTestingScope, completionScope } from './testing-red.js';
import { candidateAuthority, guideChecks } from './guide-checks.js';
import { git } from './git.js';
import { DependencyFailure, taskCommands } from './task-commands.js';
import { runSelectedCheck } from './project-tools.js';
import type { CommandObservation } from './command-checks.js';
import type { HostTask } from './index.js';
import {
  unconfirmedPrediction,
  UnavailableCheck,
  checkResult,
  type CheckScope,
  type CheckResult,
} from './check.js';
export type CheckContext = Pick<
  HostTask,
  'artifact' | 'capture' | 'config' | 'note' | 'observations' | 'worktree'
>;

/** Candidate checks use admitted commands even if the candidate updates the catalog. */
export function candidateContext(
  task: HostTask,
  capture = candidateAuthority(task),
  worktree = task.worktree,
): CheckContext {
  if (task.capture === capture && worktree === task.worktree) return task;
  return {
    capture,
    config: task.config,
    worktree,
    artifact: task.artifact.bind(task),
    note: task.note.bind(task),
    observations: task.observations.bind(task),
  };
}

function policyGrants(task: HostTask, context: CheckContext, scope?: CheckScope) {
  const { capture, worktree } = context;
  const stage = () => {
    const tree = git(worktree!, 'write-tree');
    if (!guideChecks(task, capture, tree)) return 'acceptance';
    if (git(worktree!, 'ls-files', '-z', '--modified', '--others', '--exclude-standard'))
      throw new Error('Unstaged input outside the captured guide tree');
    return 'guide';
  };
  const selected = scope ? capture.inspectVerification(scope.owner, scope.activity) : undefined;
  return scope?.activityVerification?.policy === 'amendment' &&
    scope.expected === 'pass' &&
    !scope.checkOrigin &&
    !scope.regression
    ? task.config.capture.inspectChecks('amendment')
    : selected
      ? { ...selected.grants, scripts: selected.scripts }
      : capture.inspectChecks(stage());
}

/** Select a single exact command without turning a prefix or an optional check into acceptance. */
function select(task: HostTask, context: CheckContext, id: string, scope?: CheckScope) {
  const grants = policyGrants(task, context, scope);
  const { shell } = grants;
  if (!shell.verification.includes(id) && !(scope && shell.optionalChecks?.includes(id)))
    throw new Error('Unavailable verification command: ' + id);
  if (
    scope?.regression &&
    (scope.activity !== 'testing' || scope.expected !== 'fail' || shell.verification.includes(id))
  )
    throw new Error('Only optional Testing commands may establish a regression');
  if (
    shell.supervisedChecks?.includes(id) &&
    shell.optionalChecks?.includes(id) &&
    !scope?.regression
  )
    throw new Error('Supervised optional checks require a captured regression');
  if (scope?.regression) assertTestingScope(task, scope.owner);
  return { ...grants, shell: { ...shell, verification: [id], optionalChecks: [] } };
}

/** Revalidate the exact snapshot before using any retained Host observation. */
export async function runCheck(
  task: HostTask,
  id: string,
  signal: AbortSignal,
  scope?: CheckScope,
  context: CheckContext = scope ? task : candidateContext(task),
): Promise<CheckResult> {
  signal.throwIfAborted();
  const worktree = context.worktree;
  if (!worktree) throw new Error('Missing verification workspace');
  scope = completionScope(task, id, scope);
  const grants = select(task, context, id, scope);
  if (scope?.regression) task.note({ regressionIntent: { id, scope } });
  const runtime = await taskCommands(task, context, grants, signal, undefined, scope).catch(
    (error) => prerequisiteResult(error, task, id, signal, scope),
  );
  if ('id' in runtime) return runtime;
  const history = task
    .observations<{ command?: CommandObservation }>('command')
    .filter((event) => !investigation(event, context.capture))
    .flatMap(({ command }) => (command?.inputs ? [command] : []));
  const result = await runSelectedCheck(
    context.capture,
    grants,
    { ...runtime, worktree, signal },
    await reuseObservation(task, history, scope),
    scope?.regression,
  ).catch((error) => prerequisiteResult(error, task, id, signal, scope));
  return Array.isArray(result) ? recordCheck(task, signal, id, result[0], history, scope) : result;
}

/** Replay a predicted failure only from the original private run and exact assertion. */
async function reuseObservation(
  task: HostTask,
  history: CommandObservation[],
  scope?: CheckScope,
): Promise<NonNullable<Parameters<typeof runSelectedCheck>[3]>> {
  const { latestCommand } = await import('../../verification/src/index.js');
  return (required) => {
    if (scope?.expected !== 'fail') return latestCommand(required, history);
    const prior = required.inputs.postgresql;
    if (prior && task.journal.retainsRun(prior.run) && scope.regression)
      return latestCommand({ ...required, expected: scope.regression }, history);
  };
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
  await assess(check, event, history, scope, predictionRepair(task, id, scope));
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
  if (scope && checkOrigin === 'tool' && investigativeCommand(task.capture, scope, check.id))
    return task.note({ probeResult: check, scope: selected });
  task.note({ check, scope: scope && selected, activityVerification, checkOrigin, reusedFrom });
}

async function assess(
  check: CheckResult,
  event: CommandObservation,
  history: CommandObservation[],
  scope?: CheckScope,
  repair?: ReturnType<typeof predictionRepair>,
) {
  if (event.inputs.postgresql) {
    const { confirmedContribution } = await import('../../verification/src/index.js');
    if (!confirmedContribution(event))
      check.diagnostic ??= 'Missing independent PostgreSQL evidence';
  }
  if (
    scope?.expected === 'fail' &&
    typeof check.status === 'number' &&
    check.status > 0 &&
    !check.diagnostic
  ) {
    const { reviewRegression, reviewPredictions } = await import('../../verification/src/index.js');
    const decision = repair
      ? reviewPredictions(repair.pending, repair.prior, event, repair.runtime, repair.criteria)
      : reviewRegression(event, scope.regression, history);
    check.predictionReview = decision;
    if (decision.prediction) check.regression = decision.prediction;
    else check.diagnostic = unconfirmedPrediction;
  }
}
