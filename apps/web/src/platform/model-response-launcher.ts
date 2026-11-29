import { createElement as h } from 'react';
import { DialogButton, LocalTime, ModelResponseView } from '../../../../packages/ui/src/index.js';
import { EventActivity } from './event-activity.js';
import type { TimelineEntry } from './timeline-groups.js';

/** Open the full result while keeping its actor and recorded completion time attached. */
export function ModelResponseLauncher({
  value,
  actor,
  finalResponse,
}: Pick<TimelineEntry, 'actor' | 'finalResponse'> & { value: unknown }) {
  const title = finalResponse ? 'Final model response' : 'Structured message';
  const metadata =
    (actor || finalResponse?.timestamp) &&
    h(
      'div',
      { className: 'arc-platform-inline' },
      actor && h(EventActivity, { actor }),
      finalResponse && h(LocalTime, { timestamp: finalResponse.timestamp }),
    );
  return h(DialogButton, {
    title,
    label: 'View ' + title.toLowerCase(),
    buttonIcon: 'file',
    className: 'arc-model-response-trigger',
    expandable: true,
    children: h(ModelResponseView, { value, metadata }),
  });
}
