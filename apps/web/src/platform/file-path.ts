import { createElement as h } from 'react';
import { WorkspaceLink } from '../../../../packages/ui/src/index.js';
import { guideLink, standardDocumentLink } from './guide.js';
import { useFileScope } from './file-scope.js';

/** Identify the repository path above the file displays. */
export function FilePath() {
  const file = useFileScope();
  const { detail, revisions } = file;
  const path = detail.value?.entry.path;
  return h(
    'div',
    { className: 'arc-file-path-row' },
    path && h('code', { className: 'arc-file-path' }, path),
    h(LinkedFile, { file }),
    revisions.captured.error && h('p', { role: 'alert' }, revisions.captured.error),
  );
}

/** Connect the standard definition and document using the selected, authorized capture. */
function LinkedFile({ file }: { file: ReturnType<typeof useFileScope> }) {
  const { route, project, revision, version, fileRevision, document, detail } = file;
  if (route?.kind !== 'standards' || !project || !detail.value) return null;
  if (document)
    return h(
      WorkspaceLink,
      { href: guideLink('standards', route.id, project.id, revision) },
      'Standard definition',
    );
  if (!detail.value.entry.document) return null;
  const historical = version && fileRevision !== revision ? fileRevision : undefined;
  return h(
    WorkspaceLink,
    { href: standardDocumentLink(route.id, project.id, revision, historical) },
    'Open linked Markdown',
  );
}
