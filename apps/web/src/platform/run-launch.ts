import { createElement as h } from 'react';
import type { Context } from 'cordis';
import { Button, useCommandAction, useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';
import { agentWorkspace } from './agent-workspace.js';
import { phaseRun } from './agent-run-source.js';
import { ExecutionOutcome, type RecordedOutcome } from './execution-outcome.js';
import type { ExecutionOutcomeProps } from './execution-display.js';
import { ActiveProject } from './active-project.js';
import { ExecutionSelector } from './execution-selector.js';
import { RunTaskLanes } from './run-task-lanes.js';
import { RunGoalLanes } from './run-goal-lanes.js';
import { RunIntro } from './run-intro.js';
import { RunFiles } from './run-files.js';
import { runFileWorkspace } from './run-file-workspace.js';
import { isPriorExecutionLink, runExecutionPath, runOverviewPath } from './run-route.js';
import './run-lanes.css';

const source = {
  ...phaseRun('run', {
    label: { actor: 'Task', events: 'Task events' },
    steps: [['checks', 'Candidate checks']],
    exactReceipt: true,
  }),
  path: runExecutionPath,
  followActiveActivities: true,
};

const runExecutionPlugin = agentWorkspace({
  source,
  outcome: TaskOutcome,
  controls: TaskControls,
  fileDisplay: h(RunFiles),
  eventIntro: h(RunIntro),
  selector: PriorExecutionSelector,
  route: {
    parent: runOverviewPath,
    label: 'Run detail',
    defaultColumns: 2,
    defaultOperation: 'run',
    alias: isPriorExecutionLink,
  },
  launch: {
    operation: 'run',
    command: 'task_run',
    request: (goal) => ({ command: 'task_run', goal }),
  },
});

export const runLaunchPlugin = {
  inject: ['ui', 'webCommands', 'webCommandCatalog'],
  async apply(context: Context) {
    const binding = context.webCommands;
    context.effect(() =>
      context.ui.registerWorkspaceFeature(runOverviewPath, {
        context: h(ActiveProject),
      }),
    );
    context.effect(() =>
      context.ui.registerDisplay(runOverviewPath, {
        id: 'tasks',
        label: 'Task runs',
        content: h(RunTaskLanes, { binding }),
      }),
    );
    context.effect(() =>
      context.ui.registerDisplay(runOverviewPath, {
        id: 'goals',
        label: 'Goal runs',
        content: h(RunGoalLanes, { binding }),
        defaultRegion: 1,
      }),
    );
    await context.use(runExecutionPlugin);
    await context.use(runFileWorkspace(source));
  },
};

function PriorExecutionSelector() {
  const { path } = useWorkspaceRoute();
  return isPriorExecutionLink(path) || path === runExecutionPath ? h(ExecutionSelector) : null;
}

function TaskOutcome({ value, remote }: ExecutionOutcomeProps<RecordedOutcome>) {
  return h(ExecutionOutcome, { value, remote, planned: 'Task planning complete' });
}

function TaskControls() {
  const { receipt, exact, execution } = useExecution();
  const { pending, error, perform } = useCommandAction();
  if (!receipt || !exact) return null;
  const stopped = receipt.state === 'finished';
  if (stopped && !receipt.reconcilable) return null;
  const child = execution && receipt.execution !== execution;
  const label = stopped ? 'Retry staging reconciliation' : child ? 'Stop goal round' : 'Stop task';
  return h(
    'div',
    null,
    h(
      Button,
      {
        disabled: pending,
        onClick: () =>
          void perform(stopped ? exact.retry : exact.cancel, 'Unable to update this task.'),
      },
      label,
    ),
    error && h('p', { role: 'alert' }, error),
  );
}
