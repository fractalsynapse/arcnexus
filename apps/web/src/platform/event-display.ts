import { createElement as h } from 'react';
import {
  LiveConnectionNotice,
  Tabs,
  type CommandBinding,
} from '../../../../packages/ui/src/index.js';
import { EventTimeline } from './event-timeline.js';
import { useExecution } from './execution-scope.js';
import { groupTimeline } from './timeline-groups.js';
import { useTimeline } from './use-timeline.js';

/** Follow the selected execution and display only its ordered, retained observations. */
export function EventDisplay({ binding }: { binding: CommandBinding }) {
  const { project, history, events, execution, command, active, recorded, label } = useExecution();
  const timeline = useTimeline(events && events + '/events');
  if (!project) return h('p', null, 'Select a project to see ' + label.events.toLowerCase() + '.');
  if (history.error && !events) return h('p', { role: 'alert' }, history.error);
  if (history.value && !execution)
    return h('p', null, 'No recorded ' + label.title + ' execution.');
  const view = {
    label: label.events,
    entries: groupTimeline(timeline.frames, execution, recorded?.attempt),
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
    h(Tabs, {
      label: 'Event log',
      sections: [
        { title: 'Messages', content: h(EventTimeline, { ...view, messagesOnly: true }) },
        { title: 'Full log', content: h(EventTimeline, view) },
      ],
    }),
  );
}
