import { createElement as h } from 'react';
import { RunActivityList } from './run-activity-list.js';
import type { RunActivity } from './run-activities.js';
import { RunEventLog, type RunViewScope } from './run-event-log.js';

/** Keep following the live page tail while showing collapsible activity attempts. */
export function EventTimeline({
  scope,
  activities,
}: {
  scope: RunViewScope;
  activities: readonly RunActivity[];
}) {
  const progression = activities.filter(
    ({ role, verification }) => role !== 'host' || verification,
  );
  return h(RunEventLog, { scope }, h(RunActivityList, { scope, activities: progression }));
}
