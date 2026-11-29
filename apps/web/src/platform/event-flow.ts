import { createElement as h, type ReactElement } from 'react';
import { MarkdownView, RunFlow } from '../../../../packages/ui/src/index.js';
import { RunActivityList } from './run-activity-list.js';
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
        handoff.reason &&
          h(MarkdownView, { key: 'reason', content: handoff.reason, message: true }),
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
  if (handoff.includesChildRuns && descendsFrom(activity.run, handoff.taskID))
    return BigInt(activity.id) >= BigInt(handoff.id);
  if ((activity.taskID ?? activity.scope) !== (handoff.taskID ?? handoff.scope)) return false;
  if (activity.milestone && handoff.milestones)
    return handoff.milestones.includes(activity.milestone);
  if (activity.role === 'director' && !handoff.milestones)
    return BigInt(activity.id) >= BigInt(handoff.id);
  return activity.actor && handoff.components?.includes(activity.actor.component);
}
