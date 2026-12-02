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
  const verification = entry.verification && (!role || role === 'host');
  const badge = verification
    ? h(RunActor, { role: 'host', label: 'Verification' })
    : role && h(RunActor, { role });
  return h(
    'article',
    { className: 'arc-plan-event' },
    (timestamp || actor || badge) &&
      h(
        'header',
        { className: 'arc-platform-inline' },
        h(LocalTime, { timestamp }),
        badge,
        actor && h(EventActivity, { actor }),
      ),
    message && h(TimelineMessage, { message, finalResponse, actor }),
    question && h(EventQuestion, { question, command, binding, execution }),
    !!operations.length && h(OperationGroups, { operations, execution }),
  );
}

function OperationGroups({
  operations,
  execution,
}: {
  operations: Operation[];
  execution?: string;
}) {
  const tools = operations.filter(({ check }) => !check);
  const verification = operations.filter(({ check }) => !!check);
  return [
    operationGroup('operation', tools, execution),
    operationGroup('verification result', verification, execution),
  ];
}

function operationGroup(name: string, operations: Operation[], execution?: string) {
  if (!operations.length) return;
  const label = operations.length + ' ' + name + (operations.length === 1 ? '' : 's');
  return h(
    Disclosure,
    { key: name, label },
    h(
      'ul',
      { className: 'arc-timeline-operations' },
      operations.map((entry) => h(OperationRow, { key: entry.key, entry, execution })),
    ),
  );
}
