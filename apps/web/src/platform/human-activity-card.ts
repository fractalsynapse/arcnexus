import { createElement as h } from 'react';
import { RunCard } from '../../../../packages/ui/src/index.js';
import { EventEntry } from './event-entry.js';
import { relatedGate } from './event-question.js';
import type { RunViewScope } from './run-event-log.js';
import type { TimelineEntry } from './timeline-groups.js';

/** Keep a pending gate accessible, then collapse the retained response once it is completed. */
export function HumanActivityCard({
  scope,
  entry,
  openWhileWaiting = true,
}: {
  scope: RunViewScope;
  entry: TimelineEntry;
  openWhileWaiting?: boolean;
}) {
  const { question } = entry;
  if (!question) return null;
  const answered = question.answer !== undefined;
  const waiting = !answered && !!relatedGate(question, scope.command, scope.execution);
  const completed = question.review ? 'Reviewed' : 'Answered';
  return h(
    RunCard,
    {
      resetOn: answered ? completed : waiting ? 'waiting' : 'historical',
      role: 'human',
      roleLabel: question.review ? 'Human review' : 'Human question',
      timestamp: entry.timestamp,
      state: answered ? completed : waiting ? 'Waiting' : undefined,
      defaultOpen: waiting && openWhileWaiting,
    },
    h(EventEntry, { ...scope, entry: { ...entry, timestamp: null } }),
  );
}
