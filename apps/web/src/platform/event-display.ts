import { createElement as h } from 'react';
import { LiveConnectionNotice } from '../../../../packages/ui/src/index.js';
import { EventViews } from './event-views.js';
import { useExecution } from './execution-scope.js';
import { useTimeline } from './use-timeline.js';

/** Follow the selected execution and display only its ordered, retained observations. */
export function EventDisplay() {
  const { project, history, events, execution, live, binding, active, recorded, label, missing } =
    useExecution();
  const timeline = useTimeline(events && events + '/events');
  if (!project) return h('p', null, 'Select a project to see ' + label.events.toLowerCase() + '.');
  if (missing) return null;
  if (history.error && !events) return h('p', { role: 'alert' }, history.error);
  if (history.value && !execution)
    return h('p', null, 'No recorded ' + label.title + ' execution.');
  const scope = {
    label: label.events,
    execution,
    command: live,
    binding,
    active,
    path: events,
    sequence: timeline.frames.at(-1)?.sequence,
  };
  return h(
    'div',
    { className: 'arc-platform-stack' },
    timeline.disconnected && h(LiveConnectionNotice, { label: 'Event log updates disconnected' }),
    h(EventViews, {
      key: JSON.stringify([events, recorded?.attempt]),
      scope,
      frames: timeline.frames,
      attempt: recorded?.attempt,
    }),
  );
}
