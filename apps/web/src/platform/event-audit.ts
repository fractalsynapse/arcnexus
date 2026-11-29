import { createElement as h } from 'react';
import {
  Disclosure,
  JsonView,
  LocalTime,
  RunAuditExport,
} from '../../../../packages/ui/src/index.js';
import { EventEntry } from './event-entry.js';
import { exactMessage } from './audit-entries.js';
import { useTimelineTail } from './timeline-tail.js';
import type { RunViewScope } from './event-timeline.js';
import type { TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';

interface AuditProps {
  scope: RunViewScope;
  frames: readonly TimelineFrame[];
  entries: ReadonlyMap<string, TimelineEntry>;
}

/** Preserve every received frame, including unknown observations and repeated receipts. */
export function EventAudit({ scope, frames, entries }: AuditProps) {
  const tail = useTimelineTail(scope.path, scope.active, scope.sequence);
  const name = (scope.execution ?? 'run').replace(/[^a-z0-9_-]/gi, '-');
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(
      'header',
      { className: 'arc-audit-toolbar' },
      h(
        'small',
        null,
        frames.length + (frames.length === 1 ? ' recorded event' : ' recorded events'),
      ),
      h(RunAuditExport, { filename: 'arcnexus-' + name + '-audit.jsonl', records: frames }),
    ),
    h(
      'div',
      { role: 'log', 'aria-label': scope.label, className: 'arc-plan-timeline', ...tail },
      frames.map((frame) =>
        h(AuditFrame, { key: frame.sequence, scope, frame, entry: entries.get(frame.sequence) }),
      ),
    ),
  );
}

function AuditFrame({
  scope,
  frame,
  entry,
}: {
  scope: RunViewScope;
  frame: TimelineFrame;
  entry?: TimelineEntry;
}) {
  const value = exactMessage(frame, entry);
  const described = value && (value.message || value.question || value.operations.length > 0);
  return h(
    'div',
    { className: 'arc-audit-frame' },
    described && h(EventEntry, { ...scope, entry: value }),
    h(Disclosure, {
      children: () => h(JsonView, { value: frame }),
      label: described
        ? 'Recorded event'
        : h('span', null, h(LocalTime, { timestamp: frame.timestamp }), ' ', recordLabel(frame)),
    }),
  );
}

function recordLabel({ observation }: TimelineFrame) {
  const keys = observation && typeof observation === 'object' ? Object.keys(observation) : [];
  return keys.length
    ? keys.map((key) => key.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' · ')
    : 'Recorded event';
}
