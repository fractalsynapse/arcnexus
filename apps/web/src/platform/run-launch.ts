import { createElement as h } from 'react';
import { Button, useCommandAction } from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';
import { agentWorkspace } from './agent-workspace.js';
import { phaseRun } from './agent-run-source.js';
import { ExecutionOutcome, type RecordedOutcome } from './execution-outcome.js';
import type { ExecutionOutcomeProps } from './execution-display.js';

const source = phaseRun('run', {
  label: { actor: 'Task', events: 'Task events' },
  steps: [['checks', 'Candidate checks']],
  exactReceipt: true,
});

export const runLaunchPlugin = agentWorkspace({
  source,
  outcome: TaskOutcome,
  controls: TaskControls,
  launch: {
    operation: 'run',
    command: 'task_run',
    request: (goal) => ({ command: 'task_run', goal }),
  },
});

function TaskOutcome({ value, remote }: ExecutionOutcomeProps<RecordedOutcome>) {
  return h(ExecutionOutcome, { value, remote, planned: 'Task planning complete' });
}

function TaskControls() {
  const { receipt, exact } = useExecution();
  const { pending, error, perform } = useCommandAction();
  if (!receipt || !exact) return null;
  const stopped = receipt.state === 'finished';
  if (stopped && !receipt.reconcilable) return null;
  const label = stopped ? 'Retry staging reconciliation' : 'Stop task';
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
