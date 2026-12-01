import { createElement as h } from 'react';
import { LiveConnectionNotice } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import { useLaneFilters } from './run-lane-filters.js';
import { useRunLanes, type LaneRun } from './run-lanes-data.js';
import { RunHistoryRows, RunLaneHistory, RunLaneList } from './run-lane-list.js';

const states = [
  { value: '', label: 'All results' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Failed', label: 'Failed' },
  { value: 'Waiting', label: 'Waiting' },
  { value: 'Cancelled', label: 'Cancelled' },
] as const;

export function RunTaskLanes({ binding }: { binding: WebCommands }) {
  const { project, runs, loading, disconnected, error } = useRunLanes(binding);
  const { filter, query, fields } = useLaneFilters<string>(
    '',
    'Task result',
    'Search task history',
    states,
  );
  if (!project) return h('p', null, 'Select a project to see its tasks.');
  const tasks = runs.filter(({ goalId }) => !goalId);
  const active = tasks.filter((run) => run.active);
  const history = filteredHistory(tasks, filter, query);
  return h(
    'div',
    { className: 'arc-platform-stack' },
    disconnected && h(LiveConnectionNotice, { label: 'Live Run updates disconnected' }),
    error && h('p', { role: 'alert' }, error),
    h(TaskLane, { label: 'Active tasks', loading, runs: active, project: project.id }),
    fields,
    h(TaskLane, {
      label: 'Task history',
      loading,
      runs: history,
      project: project.id,
      history: true,
    }),
  );
}

function TaskLane({
  label,
  loading,
  runs,
  project,
  history,
}: {
  label: string;
  loading: boolean;
  runs: LaneRun[];
  project: string;
  history?: boolean;
}) {
  const empty = loading
    ? 'Loading tasks…'
    : history
      ? 'No matching task runs.'
      : 'No active tasks.';
  return h(
    RunLaneList,
    { label, empty },
    runs.length ? h(history ? RunLaneHistory : RunHistoryRows, { runs, project }) : undefined,
  );
}

function filteredHistory(tasks: LaneRun[], status: string, query: string) {
  return tasks
    .filter(
      (run) =>
        !run.active &&
        (!status || run.status === status) &&
        run.instruction.toLowerCase().includes(query),
    )
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''));
}
