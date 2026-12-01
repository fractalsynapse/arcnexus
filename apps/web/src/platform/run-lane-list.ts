import { createElement as h, type PropsWithChildren } from 'react';
import { Disclosure } from '../../../../packages/ui/src/index.js';
import type { LaneRun } from './run-lanes-data.js';
import { RunLaneRow } from './run-lane-row.js';

export function RunLaneList({
  label,
  empty,
  children,
}: PropsWithChildren<{ label: string; empty: string }>) {
  return h(
    'section',
    { className: 'arc-lane', 'aria-label': label },
    h('h3', null, label),
    children ?? h('p', { className: 'arc-lane-empty', role: 'status' }, empty),
  );
}

export function RunLaneHistory({ runs, project }: { runs: LaneRun[]; project: string }) {
  const days = new Map<string, LaneRun[]>();
  for (const run of runs) {
    const date = run.updatedAt ?? run.startedAt;
    const day = date
      ? new Date(date).toLocaleDateString(undefined, { dateStyle: 'long' })
      : 'Date unavailable';
    const group = days.get(day) ?? [];
    if (!days.has(day)) days.set(day, group);
    group.push(run);
  }
  return [...days].map(([day, group], index) =>
    h(
      Disclosure,
      {
        key: day,
        label: day,
        defaultOpen: index === 0,
        variant: 'section',
        metadata: group.length + (group.length === 1 ? ' run' : ' runs'),
      },
      h(RunHistoryRows, { runs: group, project }),
    ),
  );
}

export function RunHistoryRows({
  runs,
  project,
  includeInstruction = true,
}: {
  runs: LaneRun[];
  project: string;
  includeInstruction?: boolean;
}) {
  return h(
    'ul',
    { className: 'arc-lane-list' },
    runs.map((run) =>
      h(RunLaneRow, {
        key: run.id,
        run,
        project,
        name: includeInstruction ? run.instruction.replace(/\s+/g, ' ').trim() : historyName(run),
        fullLabel: includeInstruction ? run.instruction : undefined,
      }),
    ),
  );
}

function historyName(run: LaneRun) {
  const timestamp = run.startedAt ?? run.updatedAt;
  return timestamp ? new Date(timestamp).toLocaleString() : 'Recorded run';
}
