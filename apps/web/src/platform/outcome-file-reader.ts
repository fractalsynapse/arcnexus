import { createElement as h } from 'react';
import { FileContentView, DiffView, FileViewTabs } from '../../../../packages/ui/src/index.js';
import { outcomeFile } from '../../../../packages/coordination/src/outcome-schema.js';
import type { z } from 'zod';
import { useResource } from './resource.js';

/** Keep the selected file and its recorded comparison within the same popup. */
export function OutcomeFileReader({ address }: { address: string }) {
  const read = useResource<unknown>(address);
  if (!read.error && read.value === undefined) return h('p', { role: 'status' }, 'Loading file…');
  const parsed = outcomeFile.safeParse(read.value);
  if (read.error || !parsed.success)
    return h('p', { role: 'alert' }, 'File content is unavailable for this recorded result.');
  return fileContent(parsed.data);
}

function fileContent({ content, note, path, diff }: z.output<typeof outcomeFile>) {
  const body = content !== null && h(FileContentView, { path, content });
  const changes =
    diff &&
    h(DiffView, {
      file:
        'removed' in diff
          ? { path, before: content, after: null }
          : { path, before: diff.before, after: content },
    });
  return h(
    'div',
    { className: 'arc-platform-stack' },
    note && h('p', null, note),
    changes
      ? h(FileViewTabs, { content: body, diff: changes, contentFirst: true, divided: true })
      : body,
  );
}
