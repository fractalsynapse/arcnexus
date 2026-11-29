import { createElement as h } from 'react';
import { MarkdownView } from '../../../../packages/ui/src/index.js';
import { ModelResponseLauncher } from './model-response-launcher.js';
import type { TimelineEntry } from './timeline-groups.js';

type MessageProps = Pick<TimelineEntry, 'finalResponse' | 'actor'> & { message: string };

/** Keep status messages inline and open recorded model results with a labeled action. */
export function TimelineMessage({ message, finalResponse, actor }: MessageProps) {
  const value = parseResponse(message, !!finalResponse);
  if (finalResponse || value !== undefined)
    return h(ModelResponseLauncher, {
      value: value === undefined ? message : value,
      actor,
      finalResponse,
    });
  return h(MarkdownView, {
    content:
      message === 'Planner mapped the captured project'
        ? 'Planning assessment ready. The Planner compared the project’s objectives and goals.'
        : message,
    message: true,
  });
}

function parseResponse(text: string, final: boolean): unknown {
  if (!final && !/^[{[]/.test(text.trim())) return;
  try {
    return JSON.parse(text) as unknown;
  } catch {}
}
