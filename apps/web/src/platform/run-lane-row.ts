import { createElement as h, useMemo, type ReactNode } from 'react';
import {
  elapsedTime,
  Icon,
  LocalTime,
  Tooltip,
  useElapsedClock,
  WorkspaceLink,
} from '../../../../packages/ui/src/index.js';
import { runExecutionLink } from './run-route.js';
import type { LaneRun } from './run-lanes-data.js';

type RunLaneProps = {
  project: string;
  name: string;
  run?: LaneRun;
  action?: ReactNode;
  extra?: ReactNode;
  fullLabel?: string;
  href?: string;
  history?: ReactNode;
};

export function RunLaneRow({
  project,
  name,
  run,
  action,
  extra,
  fullLabel,
  href,
  history,
}: RunLaneProps) {
  const target = run ? runExecutionLink(project, run.execution, run.receipt) : href;
  const title = target
    ? h(WorkspaceLink, { className: 'arc-lane-title', href: target }, name)
    : h('span', { className: 'arc-lane-title' }, name);
  return h(
    'li',
    { className: 'arc-lane-row' },
    h(
      'div',
      { className: 'arc-lane-name' },
      fullLabel ? h(Tooltip, { label: fullLabel, scrollable: true }, title) : title,
      h(RunLaneMetadata, { run, extra }),
    ),
    h(RunLaneStatus, { status: run?.status ?? 'Not run' }),
    action,
    history,
  );
}

function RunLaneMetadata({ run, extra }: Pick<RunLaneProps, 'run' | 'extra'>) {
  return h(
    'small',
    { className: 'arc-lane-meta' },
    extra,
    run && h(RunLaneTime, { run }),
    run && h(LocalTime, { timestamp: run.startedAt ?? run.updatedAt, date: true }),
  );
}

function RunLaneTime({ run }: { run: LaneRun }) {
  const { startedAt, updatedAt, status } = run;
  const ticking = status === 'Running';
  const reading = useMemo(() => ({ now: Date.now() }), [run]);
  const offset = useElapsedClock(ticking && !!startedAt, reading);
  const start = Date.parse(startedAt ?? '');
  const latest = ticking ? reading.now : Date.parse(updatedAt ?? startedAt ?? '');
  const elapsed = Number.isFinite(start) ? Math.max(0, latest - start) + offset : null;
  return elapsed === null ? null : h('span', { 'aria-label': 'Duration' }, elapsedTime(elapsed));
}

function RunLaneStatus({ status }: { status: LaneRun['status'] | 'Not run' }) {
  const state =
    status === 'Completed'
      ? 'passed'
      : status === 'Failed' || status === 'Blocked'
        ? 'failed'
        : status === 'Running'
          ? 'active'
          : 'pending';
  return h(
    'span',
    { className: 'arc-outcome-state arc-lane-status', 'data-evidence-state': state },
    h(
      'span',
      { className: 'arc-evidence-icon' },
      h(Icon, { name: state === 'passed' ? 'check' : state === 'failed' ? 'close' : 'circle' }),
    ),
    status,
  );
}
