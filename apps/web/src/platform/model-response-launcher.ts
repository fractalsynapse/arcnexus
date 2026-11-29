import { createElement as h } from 'react';
import { DialogButton, LocalTime, ModelResponseView } from '../../../../packages/ui/src/index.js';
import { EventActivity } from './event-activity.js';
import { displayName } from './display-name.js';
import type { TimelineEntry } from './timeline-groups.js';

/** Open the full result while keeping its actor and recorded completion time attached. */
export function ModelResponseLauncher({
  value,
  message,
  actor,
  finalResponse,
  number,
}: Pick<TimelineEntry, 'actor' | 'finalResponse'> & {
  value?: unknown;
  message?: string;
  number?: number;
}) {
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
    ...responseButton(title, actor, number),
    expandable: true,
    children: h(ResponseContent, { value, message, metadata }),
  });
}

function ResponseContent({
  value,
  message,
  metadata,
}: Parameters<typeof ModelResponseView>[0] & { message?: string }) {
  const parsed = message === undefined ? value : parseResponse(message, true);
  return h(ModelResponseView, { value: parsed === undefined ? message : parsed, metadata });
}

function responseButton(title: string, actor?: TimelineEntry['actor'], number?: number) {
  if (number === undefined)
    return {
      label: 'View ' + title.toLowerCase(),
      buttonIcon: 'file' as const,
      className: 'arc-model-response-trigger',
    };
  const hint = actor
    ? displayName(actor.component) + ' · ' + displayName(actor.activity)
    : 'Unattributed final response';
  return {
    label: String(number),
    accessibleLabel: `Response ${number} · ${hint}`,
    hint,
    className: 'arc-agent-response-circle',
  };
}

export function parseResponse(text: string, final: boolean): unknown {
  if (!final && !/^[{[]/.test(text.trim())) return;
  try {
    return JSON.parse(text) as unknown;
  } catch {}
}
