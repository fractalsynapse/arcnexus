import { createElement as h } from 'react';
import {
  Disclosure,
  LocalTime,
  RunActor,
  type RunRole,
  type CommandBinding,
  type CommandState,
} from '../../../../packages/ui/src/index.js';
import { EventQuestion } from './event-question.js';
import { EventActivity } from './event-activity.js';
import { OperationRow } from './operation-row.js';
import { TimelineMessage } from './timeline-message.js';
import type { Operation, TimelineEntry } from './timeline-groups.js';

interface EntryProps {
  entry: TimelineEntry;
  execution?: string;
  command?: CommandState;
  binding: Pick<CommandBinding, 'answer'>;
  role?: RunRole;
}

/** Keep the status message and its expandable tool calls together. */
export function EventEntry({ entry, execution, command, binding, role }: EntryProps) {
  const { timestamp, message, finalResponse, question, operations, actor } = entry;
  return h(
    'article',
    { className: 'arc-plan-event' },
    (timestamp || actor || role) &&
      h(
        'header',
        { className: 'arc-platform-inline' },
        h(LocalTime, { timestamp }),
        role && h(RunActor, { role }),
        actor && h(EventActivity, { actor }),
      ),
    message && h(TimelineMessage, { message, finalResponse, actor }),
    question && h(EventQuestion, { question, command, binding, execution }),
    !!operations.length && h(OperationGroup, { operations, execution }),
  );
}

function OperationGroup({
  operations,
  execution,
}: {
  operations: Operation[];
  execution?: string;
}) {
  const label = operations.length + (operations.length === 1 ? ' operation' : ' operations');
  return h(
    Disclosure,
    { label },
    h(
      'ul',
      { className: 'arc-timeline-operations' },
      operations.map((entry) => h(OperationRow, { key: entry.key, entry, execution })),
    ),
  );
}
