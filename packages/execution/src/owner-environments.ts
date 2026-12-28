import type { HostTask } from './index.js';
import type { Capture } from '../../architecture/src/index.js';
import { git } from './git.js';
import { taskCommands } from './task-commands.js';
import { runSelectedCheck } from './project-tools.js';
import { type CommandObservation } from './command-checks.js';
import type { CheckContext } from './run-check.js';

interface Demand {
  owner: string;
  activity: string;
  command: string;
  optional: boolean;
}

/** Pair a regression route with its passing equivalent. Never invent a predicted failure. */
function requirements(capture: Capture, owner: string) {
  if (!Object.hasOwn(capture.components, owner))
    throw Error('Unknown verification owner: ' + owner);
  const result = new Map<string, Demand>();
  for (const activity of Object.keys(capture.components[owner]!.activities)) {
    const {
      grants: { shell, bash },
      scripts,
    } = capture.inspectVerification(owner, activity);
    for (const command of [...shell.verification, ...(shell.optionalChecks ?? [])]) {
      const optional = !shell.verification.includes(command);
      const key = JSON.stringify([
        command,
        bash,
        shell.environment,
        scripts,
        shell.checkScopes?.[command],
        shell.inventoryChecks?.includes(command),
        shell.checkServices?.[command],
        shell.postgresqlChecks?.includes(command),
        shell.supervisedChecks?.includes(command),
      ]);
      if (!optional || !result.has(key)) result.set(key, { owner, activity, command, optional });
    }
  }
  return result.values();
}

/** Baseline evidence belongs exclusively to the admitted checkout, outside candidate acceptance. */
function contextFor(task: HostTask): CheckContext {
  const capture = task.config.capture;
  const { root: worktree, revision } = capture.source;
  if (
    git(worktree, 'rev-parse', 'HEAD') !== revision ||
    git(worktree, 'status', '--porcelain', '--untracked-files=all')
  )
    throw Error('Verification baseline differs from captured source');
  return {
    capture,
    worktree,
    config: task.config,
    artifact: task.artifact.bind(task),
    observations: task.observations.bind(task),
    note: task.note.bind(task),
  };
}

interface Baseline {
  baselineCommand?: CommandObservation;
}

/** Prove each distinct command with its actual runner before engineering. */
export async function verifyOwnerEnvironments(
  task: HostTask,
  owners: readonly string[],
  signal: AbortSignal,
) {
  const context = contextFor(task);
  const history = task
    .observations<Baseline>()
    .flatMap((e) => (e.baselineCommand ? [e.baselineCommand] : []));
  for (const owner of new Set(owners)) {
    for (const demand of requirements(context.capture, owner)) {
      signal.throwIfAborted();
      try {
        const event = await observe(task, context, demand, signal, history);
        recordEnvironment(task, demand, event);
      } catch (error) {
        signal.throwIfAborted();
        throw Error(
          'Baseline ' + owner + '/' + demand.activity + ' ' + demand.command + ': ' + String(error),
          { cause: error },
        );
      }
    }
  }
  contextFor(task);
}

async function observe(
  task: HostTask,
  context: CheckContext,
  demand: Demand,
  signal: AbortSignal,
  history: CommandObservation[],
) {
  const selected = select(context.capture, demand);
  const { command } = demand;
  const runtime = await taskCommands(task, context, selected, signal, undefined, demand, true);
  if (!runtime.checks) throw Error('No check provider');
  if (selected.shell.postgresqlChecks?.includes(command))
    for (const { baselineCommand } of task.observations<Baseline>())
      if (baselineCommand && !history.some((c) => c.log === baselineCommand.log))
        history.push(baselineCommand);
  const { retain, reuse } = await recorder(task, history);
  const [event] = await runSelectedCheck(
    context.capture,
    selected,
    {
      ...runtime,
      checks: { ...runtime.checks, retain },
      worktree: context.worktree!,
      signal,
    },
    reuse,
  );
  if (!event || event.command !== command) throw Error('No observation');
  return event;
}

function recordEnvironment(task: HostTask, demand: Demand, event: CommandObservation) {
  if (event.diagnostic || event.providerFailure || (!event.notApplicable && event.status !== 0))
    throw Error(event.diagnostic ?? 'exit ' + event.status + ' at ' + event.log);
  task.note({
    environmentVerified: {
      ...demand,
      log: event.log,
      digest: event.digest,
      notApplicable: event.notApplicable,
    },
  });
}

async function recorder(task: HostTask, history: CommandObservation[]) {
  const retain = (baselineCommand: CommandObservation) => {
    task.journal.assertWriter();
    task.retainArtifact(baselineCommand.log);
    task.note({ baselineCommand });
    history.push(baselineCommand);
  };
  const { latestCommand } = await import('../../verification/src/index.js');
  return {
    retain,
    reuse: (required: Parameters<typeof latestCommand>[0]) => {
      const prior = latestCommand(required, history);
      return prior?.status === 0 ? prior : undefined;
    },
  };
}

function select(capture: Capture, demand: Demand) {
  const { owner, activity, command, optional } = demand;
  const { grants, scripts } = capture.inspectVerification(owner, activity);
  if (optional && grants.shell.supervisedChecks?.includes(command))
    throw Error('No equivalent passing route');
  const shell = { ...grants.shell, verification: [command], optionalChecks: [] };
  return { ...grants, scripts, shell };
}
