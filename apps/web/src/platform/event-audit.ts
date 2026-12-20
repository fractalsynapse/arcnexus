import { createElement as h } from 'react';
import { RunAuditExport } from '../../../../packages/ui/src/index.js';
import { EventEntry } from './event-entry.js';
import { HumanActivityCard } from './human-activity-card.js';
import { RunEventLog, type RunViewScope } from './run-event-log.js';
import type { TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';

interface AuditProps {
  scope: RunViewScope;
  frames: readonly TimelineFrame[];
  entries: readonly TimelineEntry[];
}

/** Display the readable full log and export every received journal frame in order. */
export function EventAudit({ scope, frames, entries }: AuditProps) {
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
      RunEventLog,
      { scope },
      entries.map((entry) =>
        entry.question
          ? h(HumanActivityCard, { key: entry.key, scope, entry, openWhileWaiting: false })
          : h(EventEntry, { key: entry.key, ...scope, entry }),
      ),
    ),
  );
}
