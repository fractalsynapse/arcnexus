import { createElement as h } from 'react';
import { Tooltip, WorkspaceLink } from '../../../../packages/ui/src/index.js';
import { guideLink, guideRelativePath, type Guide, type FileFamily } from './guide.js';

interface ListProps {
  entries: readonly Guide[];
  kind: FileFamily;
  heading: string;
  project: string;
  revision?: string;
  changed: ReadonlySet<string>;
}

/** Present the compact, linked file rows and their retained change status. */
export function GuideList({ entries, kind, project, revision, changed, heading }: ListProps) {
  if (!entries.length) return h('p', { role: 'status' }, 'No files match these filters.');
  return h(
    'ul',
    { className: 'arc-guide-list', 'aria-label': heading },
    entries.map((entry) =>
      h(GuideRow, {
        key: entry.id,
        entry,
        kind,
        project,
        revision,
        changed: changed.has(entry.path),
      }),
    ),
  );
}

function GuideRow({
  entry,
  kind,
  project,
  revision,
  changed,
}: Omit<ListProps, 'entries' | 'changed' | 'heading'> & { entry: Guide; changed: boolean }) {
  const href = guideLink(kind, entry.id, project, revision);
  const link = h(WorkspaceLink, { href }, guideRelativePath(entry));
  const description = entry.description ?? entry.name ?? entry.path;
  return h(
    'li',
    { className: 'arc-guide-row', 'data-changed': changed ? '' : undefined },
    h(Tooltip, { label: description }, link),
    entry.priority !== undefined &&
      h(
        'span',
        { className: 'arc-guide-priority', 'aria-label': 'Priority ' + entry.priority },
        entry.priority,
      ),
    h(
      'span',
      { className: 'arc-guide-topics' },
      entry.topics?.map((topic) => h('small', { key: topic }, topic)),
    ),
    entry.updated &&
      h('time', { dateTime: entry.updated }, new Date(entry.updated).toLocaleDateString()),
    changed && h('small', { className: 'arc-guide-changed' }, 'Changed'),
  );
}
