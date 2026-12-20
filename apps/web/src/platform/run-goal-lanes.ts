import { createElement as h, type ReactNode } from 'react';
import { Disclosure } from '../../../../packages/ui/src/index.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import type { GuideCollection } from './guide.js';
import { RunLaneList } from './run-lane-list.js';
import { GoalLaneRow } from './run-goal-row.js';
import { useRunLanes, type GoalLane, type LaneRun } from './run-lanes-data.js';
import { useResource } from './resource.js';
import { useLaneFilters } from './run-lane-filters.js';

const filters = [
  { value: 'all', label: 'All goals' },
  { value: 'recent', label: 'Recently run' },
  { value: 'failed', label: 'Needs attention' },
  { value: 'new', label: 'Not run yet' },
] as const;
type Filter = (typeof filters)[number]['value'];

export function RunGoalLanes({ binding }: { binding: WebCommands }) {
  const { project, root, canQueue, runs, error } = useRunLanes(binding);
  const { filter, query, fields } = useLaneFilters<Filter>(
    'all',
    'Goal view',
    'Search goals',
    filters,
  );
  const suffix = project && '?revision=' + encodeURIComponent(project.revision);
  const goals = useResource<GuideCollection>(root && root + '/goals' + suffix);
  if (!project || !root) return h('p', null, 'Select a project to see its goals.');
  const [active, history] = goalLanes(goals.value, runs, query, filter);
  const queue = canQueue ? binding.submitWorkflow?.bind(binding) : undefined;
  const props = { project, root, queue };
  const problem = goals.error ?? error;
  return h(
    'div',
    { className: 'arc-platform-stack' },
    problem && h('p', { role: 'alert' }, problem),
    h(GoalGroup, { ...props, lanes: active, label: 'Active goals', empty: 'No active goals.' }),
    fields,
    h(GoalGroup, {
      ...props,
      lanes: history,
      label: 'Standing goals',
      empty: !goals.value ? 'Loading goals…' : 'No matching goal runs.',
      collapsible: true,
    }),
  );
}

type GoalLaneProps = Omit<Parameters<typeof GoalLaneRow>[0], 'lane'>;
type GroupProps = GoalLaneProps & {
  lanes: GoalLane[];
  label: string;
  empty: string;
  collapsible?: boolean;
};

function GoalGroup({ lanes, label, empty, collapsible, ...props }: GroupProps) {
  const rows = lanes.length ? h(GoalRows, { ...props, lanes }) : undefined;
  return h(
    RunLaneList,
    { label, empty },
    collapsible && rows ? goalDisclosure(lanes.length, rows) : rows,
  );
}

function GoalRows({ lanes, ...props }: { lanes: GoalLane[] } & GoalLaneProps) {
  return h(
    'ul',
    { className: 'arc-lane-list' },
    lanes.map((lane) => h(GoalLaneRow, { ...props, lane, key: lane.id })),
  );
}

function goalDisclosure(count: number, rows: ReactNode) {
  return h(
    Disclosure,
    {
      label: 'Browse goals',
      defaultOpen: true,
      variant: 'section',
      metadata: count + (count === 1 ? ' goal' : ' goals'),
    },
    rows,
  );
}

function goalLanes(
  goals: GuideCollection | undefined,
  runs: LaneRun[],
  query: string,
  filter: Filter,
) {
  const indexed = assignRuns(runs);
  const guides = new Map(goals?.entries.map((guide) => [guide.id, guide]));
  const ids = new Set([...guides.keys(), ...indexed.keys()]);
  const active: GoalLane[] = [];
  const history: GoalLane[] = [];
  for (const id of ids) {
    const lane = { id, guide: guides.get(id), runs: indexed.get(id) ?? [] };
    if (lane.runs.some((run) => run.active)) active.push(lane);
    else if (matches(lane, query, filter)) history.push(lane);
  }
  return [active, sortGoals(history, filter)] as const;
}

function assignRuns(runs: LaneRun[]) {
  const indexed = new Map<string, LaneRun[]>();
  const ordered = runs.toSorted(
    (left, right) =>
      Number(right.active) - Number(left.active) ||
      (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''),
  );
  for (const run of ordered) {
    if (!run.goalId) continue;
    const matches = indexed.get(run.goalId);
    if (matches) matches.push(run);
    else indexed.set(run.goalId, [run]);
  }
  return indexed;
}

function matches({ id, guide, runs }: GoalLane, query: string, filter: Filter) {
  const terms = [id, guide?.name, guide?.description, guide?.path, ...(guide?.topics ?? [])];
  if (!terms.some((value) => value?.toLowerCase().includes(query))) return false;
  if (filter === 'recent') return runs.length > 0;
  if (filter === 'failed') return runs[0]?.status === 'Failed' || runs[0]?.status === 'Blocked';
  return filter !== 'new' || !runs.length;
}

function sortGoals(lanes: GoalLane[], filter: Filter) {
  return lanes.sort((left, right) => {
    const recent = (right.runs[0]?.updatedAt ?? '').localeCompare(left.runs[0]?.updatedAt ?? '');
    const priority = (left.guide?.priority ?? Infinity) - (right.guide?.priority ?? Infinity);
    return (
      (filter === 'recent' && recent) ||
      priority ||
      (left.guide?.path ?? left.id).localeCompare(right.guide?.path ?? right.id)
    );
  });
}
