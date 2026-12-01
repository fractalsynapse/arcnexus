import { createElement as h } from 'react';
import { FileContentView, DiffView, FileViewTabs } from '../../../../packages/ui/src/index.js';
import { outcomeFile } from '../../../../packages/coordination/src/outcome-schema.js';
import type { z } from 'zod';
import { useResource } from './resource.js';

type File = z.output<typeof outcomeFile>;

/** Keep the selected file and its recorded comparison together in a popup or workspace. */
export function OutcomeFileReader({
  address,
  view,
  refresh,
}: {
  address?: string;
  view?: 'content' | 'changes';
  refresh?: string;
}) {
  const read = useResource<unknown>(address, refresh);
  if (!address) return null;
  if (!read.error && read.value === undefined) return h('p', { role: 'status' }, 'Loading file…');
  const parsed = outcomeFile.safeParse(read.value);
  if (read.error || !parsed.success)
    return h('p', { role: 'alert' }, 'File content is unavailable for this recorded result.');
  return fileContent(parsed.data, view);
}

function fileContent(file: File, view?: 'content' | 'changes') {
  const { content, note, path } = file;
  const changes = fileChanges(file);
  if (view === 'changes') return changes ?? h('p', null, 'No recorded changes for this file.');
  const body = content !== null && h(FileContentView, { path, content });
  return h(
    'div',
    { className: 'arc-platform-stack' },
    note && h('p', null, note),
    changes && !view
      ? h(FileViewTabs, { content: body, diff: changes, contentFirst: true, divided: true })
      : body,
  );
}

function fileChanges({ content, path, diff }: File) {
  if (!diff) return;
  return h(DiffView, {
    file:
      'removed' in diff
        ? { path, before: content, after: null }
        : { path, before: diff.before, after: content },
  });
}
