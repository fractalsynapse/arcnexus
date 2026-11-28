import { createElement as h } from 'react';
import type { ActivityAttribution } from './timeline-groups.js';
import { displayName } from './display-name.js';

/** Name the component and activity captured for a timeline item. */
export function EventActivity({ actor }: { actor: ActivityAttribution }) {
  const { component, activity } = actor;
  return h(
    'small',
    { className: 'arc-event-activity' },
    displayName(component),
    ' · ',
    displayName(activity),
  );
}
