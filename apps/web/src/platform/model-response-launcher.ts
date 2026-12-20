import { createElement as h } from 'react';
import {
  DialogButton,
  LocalTime,
  ModelResponseView,
  responseActivityIcon,
} from '../../../../packages/ui/src/index.js';
import { EventActivity } from './event-activity.js';
import { displayName } from './display-name.js';
import { useResource } from './resource.js';
import type { TimelineEntry } from './timeline-groups.js';
import { outcomeResultSchema } from '../../../../packages/coordination/src/outcome-schema.js';
import { outcomePresentation } from './outcome-presentation.js';
import type { OutcomeFileScope } from './outcome-file-explorer.js';

/** Open the full result while keeping its actor and recorded completion time attached. */
export function ModelResponseLauncher({
  value,
  message,
  path,
  actor,
  finalResponse,
  number,
  fileScope,
}: Pick<TimelineEntry, 'actor' | 'finalResponse'> & {
  value?: unknown;
  message?: string;
  path?: string;
  number?: number;
  fileScope?: OutcomeFileScope;
}) {
  const title = finalResponse ? 'Final model response' : 'Structured message';
  return h(DialogButton, {
    title,
    ...responseButton(title, actor, number),
    expandable: true,
    children: h(ResponseContent, {
      value,
      message,
      metadata: responseMetadata(actor, finalResponse),
      path,
      fileScope,
    }),
  });
}

function responseMetadata(
  actor: TimelineEntry['actor'],
  finalResponse: TimelineEntry['finalResponse'],
) {
  return (
    (actor || finalResponse?.timestamp) &&
    h(
      'div',
      { className: 'arc-platform-inline' },
      actor && h(EventActivity, { actor }),
      finalResponse && h(LocalTime, { timestamp: finalResponse.timestamp }),
    )
  );
}

function ResponseContent({
  value,
  message,
  metadata,
  path,
  fileScope,
}: Parameters<typeof ModelResponseView>[0] & {
  message?: string;
  path?: string;
  fileScope?: OutcomeFileScope;
}) {
  const response = useResource<{ message: string; result?: Record<string, unknown> }>(path);
  if (response.error) return h('p', { role: 'alert' }, response.error);
  if (path && !response.value) return h('p', { role: 'status' }, 'Loading response…');
  const text = response.value?.message ?? message;
  const parsed = text === undefined ? value : parseResponse(text, true);
  const result = outcomeResultSchema.safeParse(response.value?.result).data;
  const presentation = result && fileScope && outcomePresentation(result, fileScope);
  return h(ModelResponseView, {
    value: parsed === undefined ? text : parsed,
    result,
    renderField: presentation
      ? (key) => presentation[key as keyof typeof presentation]?.()
      : undefined,
    metadata,
  });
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
    buttonIcon: responseActivityIcon(actor?.activity),
    className: 'arc-agent-response-circle',
  };
}

export function parseResponse(text: string, final: boolean): unknown {
  if (!final && !/^[{[]/.test(text.trim())) return;
  try {
    return JSON.parse(text) as unknown;
  } catch {}
}
