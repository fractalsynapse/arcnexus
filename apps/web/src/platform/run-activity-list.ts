import { createElement as h } from 'react';
import { elapsedTime, RunCard, type RunState } from '../../../../packages/ui/src/index.js';
import { EventEntry } from './event-entry.js';
import { HumanActivityCard } from './human-activity-card.js';
import {
  activityDisclosure,
  useActivityDisclosures,
  type ActivityDisclosures,
} from './run-activity-disclosures.js';
import { displayName } from './display-name.js';
import { milestoneState, type RunActivity } from './run-activities.js';
import type { RunViewScope } from './run-event-log.js';

type ActivityGroup = { id: string; rows: RunActivity[]; milestone?: string; scope: string };

/** Preserve chronological ordering when a milestone's attempts are interrupted by host work. */
export function RunActivityList({
  scope,
  activities,
}: {
  scope: RunViewScope;
  activities: readonly RunActivity[];
}) {
  const choices = useActivityDisclosures(scope.followActiveActivities);
  return h(
    'div',
    { className: 'arc-run-list' },
    groups(activities).map((group) => milestoneCard(group, scope, choices)),
  );
}

function milestoneCard(group: ActivityGroup, scope: RunViewScope, choices?: ActivityDisclosures) {
  const first = group.rows[0]!;
  const cards = group.rows.map((row) => activityCard(row, scope, choices));
  const hasOpenChild =
    choices &&
    group.rows.some((row) => activityDisclosure(scope, [row], choices, 'activity:' + row.id).open);
  if (!group.milestone) return cards;
  return h(
    RunCard,
    {
      key: group.id,
      title: displayName(group.milestone),
      role: first.role,
      roleLabel: 'Milestone',
      name: first.actor && displayName(first.actor.component),
      timestamp: first.timestamp,
      details:
        group.rows.length + (group.rows.length === 1 ? ' agent activity' : ' agent activities'),
      state: status(milestoneState(group.rows), scope.active),
      ...activityDisclosure(scope, group.rows, choices, 'milestone:' + group.id, hasOpenChild),
    },
    h('div', { className: 'arc-run-list' }, cards),
  );
}

function groups(activities: readonly RunActivity[]) {
  const ordered: ActivityGroup[] = [];
  for (const row of activities) {
    const previous = ordered.at(-1);
    if (row.milestone && previous?.milestone === row.milestone && previous.scope === row.scope) {
      previous.rows.push(row);
    } else ordered.push({ id: row.id, rows: [row], milestone: row.milestone, scope: row.scope });
  }
  return ordered;
}

function activityCard(row: RunActivity, scope: RunViewScope, choices?: ActivityDisclosures) {
  if (row.role === 'human' && row.entries[0])
    return h(HumanActivityCard, { key: row.id, scope, entry: row.entries[0] });
  const entries = row.entries.map((entry) =>
    h(EventEntry, { key: entry.key, ...scope, entry, role: row.role }),
  );
  if (!row.state || !row.actor) return entries;
  const attempt = row.attempt ?? 1;
  return h(
    RunCard,
    {
      key: row.id,
      title: displayName(row.actor.activity) + (attempt > 1 ? ' · Attempt ' + attempt : ''),
      role: row.role,
      name: displayName(row.actor.component),
      timestamp: row.timestamp,
      state: status(row.state, scope.active),
      details: activityDetails(row.durationMs, entries.length),
      ...activityDisclosure(scope, [row], choices, 'activity:' + row.id),
    },
    entries.length ? h('div', { className: 'arc-run-list' }, entries) : undefined,
  );
}

function activityDetails(duration: number | undefined, events: number) {
  const count = events + (events === 1 ? ' event' : ' events');
  return duration === undefined ? count : elapsedTime(duration) + ' · ' + count;
}

function status(state: RunState | undefined, active: boolean) {
  return state === 'Running' && !active ? 'Interrupted' : state;
}
