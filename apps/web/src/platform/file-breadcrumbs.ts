import { createElement as h } from 'react';
import {
  CommitLink,
  DialogButton,
  Readouts,
  WorkspaceLink,
} from '../../../../packages/ui/src/index.js';
import { fileParentLink } from './guide.js';
import { useFileScope } from './file-scope.js';

/** Identify the file route and expose recorded Git information on demand. */
export function FileBreadcrumbs() {
  const { route } = useFileScope();
  if (!route) return null;
  const parent = route.workspace.run;
  const type = route.family.label.slice(0, -1);
  return h(
    'div',
    { className: 'arc-file-breadcrumbs' },
    h(
      'nav',
      { 'aria-label': 'Breadcrumb' },
      h(WorkspaceLink, { href: fileParentLink(route) }, parent.label.title),
      h('span', { 'aria-hidden': true }, ' / '),
      h('span', { 'aria-current': 'page' }, type),
    ),
    h(FileGitInformation, { type }),
  );
}

function FileGitInformation({ type }: { type: string }) {
  const { revision, fileRevision, project } = useFileScope();
  return h(DialogButton, {
    icon: 'info',
    title: 'Git information',
    children: h(Readouts, {
      values: [
        ['File type', type],
        ['File revision', h(CommitLink, { revision: fileRevision, remote: project?.remote })],
        ['Repository capture', h(CommitLink, { revision, remote: project?.remote })],
      ],
    }),
  });
}
