import { createElement as h } from 'react';
import { MarkdownView } from '../../../../packages/ui/src/index.js';
import { ModelResponseLauncher, parseResponse } from './model-response-launcher.js';
import type { TimelineEntry } from './timeline-groups.js';

type MessageProps = Pick<TimelineEntry, 'finalResponse' | 'actor'> & { message: string };

/** Keep status messages inline and open recorded model results with a labeled action. */
export function TimelineMessage({ message, finalResponse, actor }: MessageProps) {
  if (finalResponse) return h(ModelResponseLauncher, { message, actor, finalResponse });
  const value = parseResponse(message, false);
  if (value !== undefined) return h(ModelResponseLauncher, { value, actor });
  return h(MarkdownView, {
    content:
      message === 'Planner mapped the captured project'
        ? 'Planning assessment ready. The Planner compared the project’s objectives and goals.'
        : message,
    message: true,
  });
}
