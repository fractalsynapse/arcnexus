import { createElement as h } from 'react';
import type { CommandBinding, CommandState } from '../../../../packages/ui/src/index.js';
import { RunActivityList } from './run-activity-list.js';
import type { RunActivity } from './run-activities.js';
import { useTimelineTail } from './timeline-tail.js';

export interface RunViewScope {
  label: string;
  execution?: string;
  command: CommandState;
  binding: CommandBinding;
  active: boolean;
  path?: string;
  sequence?: string;
}

/** Keep following the live page tail while showing collapsible activity attempts. */
export function EventTimeline({
  scope,
  activities,
}: {
  scope: RunViewScope;
  activities: readonly RunActivity[];
}) {
  const tail = useTimelineTail(scope.path, scope.active, scope.sequence);
  return h(
    'div',
    { role: 'log', 'aria-label': scope.label, className: 'arc-plan-timeline', ...tail },
    h(RunActivityList, { scope, activities }),
  );
}
