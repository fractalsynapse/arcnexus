import { createElement as h, useMemo } from 'react';
import { Tabs } from '../../../../packages/ui/src/index.js';
import { EventTimeline, type RunViewScope } from './event-timeline.js';
import { EventAudit } from './event-audit.js';
import { EventFlow } from './event-flow.js';
import { projectTimeline } from './timeline-groups.js';
import { auditEntries } from './audit-entries.js';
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
        content: h(EventAudit, { scope, frames: view.frames, entries: view.audit }),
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
  const audit = auditEntries(frames, entries);
  return {
    frames,
    audit,
    activities: runActivities(frames, audit),
    handoffs: runHandoffs(frames),
    descendsFrom: runLineage(frames),
  };
}
