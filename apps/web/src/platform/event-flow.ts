import { createElement as h, type ReactElement } from 'react';
import { RunFlow } from '../../../../packages/ui/src/index.js';
import { RunActivityList } from './run-activity-list.js';
import { TimelineMessage } from './timeline-message.js';
import type { RunActivity } from './run-activities.js';
import type { RecordedHandoff } from './run-handoffs.js';
import type { RunViewScope } from './event-timeline.js';
import type { runLineage } from './run-lineage.js';

/** Connect recorded routing decisions to the activities from the same scoped journal. */
export function EventFlow({
  scope,
  activities,
  handoffs,
  descendsFrom,
}: {
  scope: RunViewScope;
  activities: readonly RunActivity[];
  handoffs: readonly RecordedHandoff[];
  descendsFrom: ReturnType<typeof runLineage>;
}): ReactElement {
  const index = new Map(handoffs.map((item) => [item.id, item]));
  return h(RunFlow, {
    handoffs,
    detail: ({ id }) => {
      const handoff = index.get(id)!;
      const related = activities.filter((activity) => belongs(handoff, activity, descendsFrom));
      return [
        handoff.reason && h(TimelineMessage, { key: 'reason', message: handoff.reason }),
        related.length
          ? h(RunActivityList, { key: 'activities', scope, activities: related })
          : h('p', { key: 'empty' }, 'No related activity has been recorded.'),
      ];
    },
  });
}

function belongs(
  handoff: RecordedHandoff,
  activity: RunActivity,
  descendsFrom: ReturnType<typeof runLineage>,
) {
  if (handoff.activityIDs?.includes(activity.id)) return true;
  const sequence = BigInt(activity.id);
  if (sequence < BigInt(handoff.id) || (handoff.until && sequence >= BigInt(handoff.until)))
    return false;
  if (handoff.includesChildRuns && descendsFrom(activity.run, handoff.taskID))
    return !handoff.components || ownsActivity(handoff, activity);
  if ((activity.taskID ?? activity.scope) !== (handoff.taskID ?? handoff.scope)) return false;
  if (activity.milestone && handoff.milestones)
    return handoff.milestones.includes(activity.milestone);
  if (activity.role === 'director' && !handoff.milestones)
    return handoff.role === 'director' || (handoff.role === 'reviewer' && !handoff.activityIDs);
  return ownsActivity(handoff, activity);
}

function ownsActivity(handoff: RecordedHandoff, activity: RunActivity) {
  return activity.actor && handoff.components?.includes(activity.actor.component);
}
