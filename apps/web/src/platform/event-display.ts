import { createElement as h, type ReactNode } from 'react';
import { LiveConnectionNotice } from '../../../../packages/ui/src/index.js';
import { EventViews } from './event-views.js';
import { useExecution } from './execution-scope.js';
import { useTimeline } from './use-timeline.js';

/** Follow the selected execution and display only its ordered, retained observations. */
export function EventDisplay({ intro }: { intro?: ReactNode }) {
  const scope = useExecution();
  const { events, recorded } = scope;
  const legacy = useTimeline(!scope.timeline && events ? events + '/events' : undefined);
  const timeline = scope.timeline ?? legacy;
  const unavailable = eventPlaceholder(scope);
  return h(
    'div',
    { className: 'arc-platform-stack' },
    intro,
    unavailable,
    timeline.disconnected && h(LiveConnectionNotice, { label: 'Event log updates disconnected' }),
    unavailable === undefined &&
      h(EventViews, {
        key: JSON.stringify([events, recorded?.attempt]),
        scope: eventScope(scope, timeline.frames.at(-1)?.sequence),
        frames: timeline.frames,
        attempt: recorded?.attempt,
      }),
  );
}

function eventPlaceholder({
  project,
  missing,
  history,
  events,
  execution,
  label,
  receipt,
}: ReturnType<typeof useExecution>) {
  if (!project) return h('p', null, 'Select a project to see ' + label.events.toLowerCase() + '.');
  if (missing) return null;
  if (history.error && !events) return h('p', { role: 'alert' }, history.error);
  if (receipt?.state === 'queued' && !execution)
    return h('p', { role: 'status' }, 'Queued for a capacity provider.');
  if (history.value && !execution)
    return h('p', null, 'No recorded ' + label.title + ' execution.');
}

function eventScope(scope: ReturnType<typeof useExecution>, sequence?: string) {
  return {
    label: scope.label.events,
    execution: scope.execution,
    command: scope.live,
    binding: scope.exact ?? scope.binding,
    active: scope.active,
    followActiveActivities: scope.source.followActiveActivities,
    path: scope.events,
    sequence,
  };
}
