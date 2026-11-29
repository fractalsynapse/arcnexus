import { createElement as h } from 'react';
import { LiveConnectionNotice, type CommandBinding } from '../../../../packages/ui/src/index.js';
import { EventViews } from './event-views.js';
import { useExecution } from './execution-scope.js';
import { useTimeline } from './use-timeline.js';

/** Follow the selected execution and display only its ordered, retained observations. */
export function EventDisplay({ binding }: { binding: CommandBinding }) {
  const { project, history, events, execution, command, active, recorded, label } = useExecution();
  const timeline = useTimeline(events && events + '/events');
  if (!project) return h('p', null, 'Select a project to see ' + label.events.toLowerCase() + '.');
  if (history.error && !events) return h('p', { role: 'alert' }, history.error);
  if (history.value && !execution)
    return h('p', null, 'No recorded ' + label.title + ' execution.');
  const scope = {
    label: label.events,
    execution,
    command,
    binding,
    active,
    path: events,
    sequence: timeline.frames.at(-1)?.sequence,
  };
  return h(
    'div',
    { className: 'arc-platform-stack' },
    timeline.disconnected && h(LiveConnectionNotice, { label: 'Event log updates disconnected' }),
    h(EventViews, { scope, frames: timeline.frames, attempt: recorded?.attempt }),
  );
}
