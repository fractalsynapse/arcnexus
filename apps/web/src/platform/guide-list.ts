import { createElement as h, type ReactElement } from 'react';
import { GuideTopicChips } from './guide-topic-chips.js';
import { FileTree, Icon, Tooltip, WorkspaceLink } from '../../../../packages/ui/src/index.js';
import {
  guideLink,
  guideName,
  guideRelativePath,
  type Guide,
  type FileWorkspaceOptions,
} from './guide.js';

interface ListProps {
  entries: readonly Guide[];
  kind: string;
  run: FileWorkspaceOptions['run'];
  heading: string;
  project: string;
  revision?: string;
  execution?: string;
  changed: ReadonlySet<string>;
  root: string;
  filter?: string;
}

/** Present the compact, linked file rows and their retained change status. */
export function GuideList({
  entries,
  changed,
  heading,
  root,
  filter,
  ...route
}: ListProps): ReactElement {
  return h(FileTree, {
    key: route.kind,
    root,
    label: heading,
    filter,
    files: entries.map((entry) => {
      const modified = changed.has(entry.path);
      return {
        id: entry.id,
        path: guideRelativePath(entry),
        changed: modified,
        content: h(GuideRow, { entry, ...route, changed: modified }),
      };
    }),
  });
}

type RowProps = Pick<ListProps, 'kind' | 'run' | 'project' | 'revision' | 'execution'> & {
  entry: Guide;
  changed: boolean;
};

function GuideRow({ entry, kind, run, project, revision, execution, changed }: RowProps) {
  const href = guideLink(run, kind, entry.id, project, revision, { execution });
  const link = h(WorkspaceLink, { href }, guideName(entry));
  const description = entry.description ?? entry.name ?? entry.path;
  return h(
    'div',
    { className: 'arc-guide-row', 'data-changed': changed ? '' : undefined },
    h(
      'span',
      { className: 'arc-guide-name' },
      h(Icon, { name: 'file' }),
      h(Tooltip, { label: description }, link),
    ),
    entry.priority !== undefined &&
      h(
        'span',
        { className: 'arc-guide-priority', 'aria-label': 'Priority ' + entry.priority },
        entry.priority,
      ),
    h(GuideTopicChips, { topics: entry.topics }),
    entry.updated &&
      h('time', { dateTime: entry.updated }, new Date(entry.updated).toLocaleDateString()),
    changed && h('small', { className: 'arc-guide-changed' }, 'Changed'),
  );
}
