import { createElement as h, useMemo } from 'react';
import { Tabs } from '../../../../packages/ui/src/index.js';
import { EventTimeline } from './event-timeline.js';
import type { RunViewScope } from './run-event-log.js';
import { EventAudit } from './event-audit.js';
import { EventFlow } from './event-flow.js';
import { projectTimeline } from './timeline-groups.js';
import { runActivityEntries } from './run-activity-entries.js';
import { runActivities } from './run-activities.js';
import { runHandoffs } from './run-handoffs.js';
import { runLineage } from './run-lineage.js';
import type { TimelineFrame } from './timeline-stream.js';

interface EventViewsProps {
  scope: RunViewScope;
  frames: readonly TimelineFrame[];
  attempt?: string;
}

/** Share one presentation of a selected journal across execution workspaces. */
export function EventViews({ scope, frames, attempt }: EventViewsProps) {
  const { execution, sequence } = scope;
  const view = useMemo(
    () => projectViews(frames, execution, attempt, sequence),
    [frames, execution, attempt, sequence],
  );
  return h(Tabs, {
    label: 'Event log',
    sections: [
      { title: 'Timeline', content: h(EventTimeline, { scope, activities: view.activities }) },
      {
        title: 'Flow',
        content: h(EventFlow, {
          scope,
          activities: view.activities,
          handoffs: view.handoffs,
          descendsFrom: view.descendsFrom,
        }),
      },
      {
        title: 'Audit',
        content: h(EventAudit, { scope, frames: view.frames, entries: view.entries }),
      },
    ],
  });
}

function projectViews(
  source: readonly TimelineFrame[],
  execution?: string,
  attempt?: string,
  sequence?: string,
) {
  const { frames, entries } = projectTimeline(sequence ? source : [], execution, attempt);
  return {
    frames,
    entries,
    activities: runActivities(frames, runActivityEntries(frames, entries)),
    handoffs: runHandoffs(frames),
    descendsFrom: runLineage(frames),
  };
}
