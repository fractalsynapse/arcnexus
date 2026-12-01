import { useSyncExternalStore } from 'react';
import type { WorkflowRunLane } from '../../../../packages/commands/src/browser.js';
import {
  executionNotice,
  executionResource,
  type ExecutionReference,
} from '../../../../packages/coordination/src/execution-resources.js';
import { useExecutionChanges } from './execution-changes.js';
import type { Guide } from './guide.js';
import { useResource } from './resource.js';
import { usePlatformSession } from './session.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';

type LaneStatus =
  'Running' | 'Queued' | 'Waiting' | 'Completed' | 'Failed' | 'Cancelled' | 'Recorded';

export type LaneRun = {
  id: string;
  execution?: string | null;
  receipt?: string;
  goalId?: string | null;
  instruction: string;
  status: LaneStatus;
  active: boolean;
  startedAt?: string | null;
  updatedAt?: string | null;
};

export type GoalLane = { guide: Guide; runs: LaneRun[] };

export function useRunLanes(binding: WebCommands) {
  const { project } = usePlatformSession();
  const root = project && '/projects/' + encodeURIComponent(project.id);
  const collection = root && root + '/' + executionResource('run');
  const updates = useExecutionChanges(executionNotice('run'), collection);
  const command = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const receipts = useResource<{ entries?: WorkflowRunLane[] }>(
    root && root + '/commands/runs',
    command,
  );
  const references = useResource<{ entries?: ExecutionReference[] }>(collection, updates.epoch);
  return {
    project,
    root,
    runs: laneRuns(receipts.value?.entries ?? [], references.value?.entries ?? []),
    loading: Boolean(project && (!receipts.value || !references.value)),
    disconnected: updates.disconnected || command.disconnected,
    error: receipts.error ?? references.error,
    canQueue: Boolean(binding.submitWorkflow && command.supported.includes('run')),
  };
}

function laneRuns(receipts: WorkflowRunLane[], references: ExecutionReference[]) {
  const retained = new Map(references.map((reference) => [reference.execution, reference]));
  const runs: LaneRun[] = [];
  const seen = new Set<string>();
  for (const receipt of receipts) {
    const execution = receipt.execution;
    const recorded = execution ? retained.get(execution) : undefined;
    if (execution && seen.has(execution)) continue;
    if (execution) {
      seen.add(execution);
      retained.delete(execution);
    }
    runs.push(receiptRun(receipt, recorded));
  }
  for (const recorded of retained.values()) {
    if (recorded.task)
      runs.push({
        id: recorded.execution,
        execution: recorded.execution,
        goalId: recorded.task.goalId,
        instruction: recorded.task.instruction,
        status: recordedStatus(recorded),
        active: recorded.active,
        startedAt: recorded.startedAt,
        updatedAt: recorded.updatedAt,
      });
  }
  return runs;
}

function receiptRun(
  { id, execution, instruction, goalId, state, result }: WorkflowRunLane,
  recorded?: ExecutionReference,
): LaneRun {
  return {
    id: execution ?? id,
    execution,
    receipt: id,
    goalId: goalId ?? recorded?.task?.goalId,
    instruction,
    status:
      state === 'queued'
        ? 'Queued'
        : state === 'running'
          ? 'Running'
          : state === 'waiting'
            ? 'Waiting'
            : resultStatus(result),
    active: state !== 'finished',
    startedAt: recorded?.startedAt,
    updatedAt: recorded?.updatedAt,
  };
}

function recordedStatus({ task, active }: ExecutionReference): LaneStatus {
  return active ? 'Running' : resultStatus(task?.result);
}

function resultStatus(result?: string | null): LaneStatus {
  if (result === 'failed' || result === 'invalid') return 'Failed';
  if (result === 'cancelled') return 'Cancelled';
  if (result === 'blocked') return 'Waiting';
  return result ? 'Completed' : 'Recorded';
}
