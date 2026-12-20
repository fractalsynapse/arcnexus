import { createElement as h, type PropsWithChildren } from 'react';
import { WorkspaceLink } from '../../../../packages/ui/src/index.js';
import { guideLink } from './guide.js';
import { capturedVersion } from './file-revisions.js';
import { useFileScope } from './file-scope.js';

/** Identify the repository path above the file displays. */
export function FilePath() {
  const file = useFileScope();
  const { detail, revisions } = file;
  const path = detail.value?.entry.path;
  return h(
    RepositoryFilePath,
    { path },
    h(LinkedFile, { file }),
    revisions.captured.error && h('p', { role: 'alert' }, revisions.captured.error),
  );
}

export function RepositoryFilePath({ path, children }: PropsWithChildren<{ path?: string }>) {
  return h(
    'div',
    { className: 'arc-file-path-row' },
    path && h('code', { className: 'arc-file-path' }, path),
    children,
  );
}

/** Connect the standard definition and document using the selected, authorized capture. */
function LinkedFile({ file }: { file: ReturnType<typeof useFileScope> }) {
  const { route, project, revision, document, detail } = file;
  if (!route?.family.document || !project || !detail.value) return null;
  if (!document && !detail.value.entry.document) return null;
  const { version, fileRevision, linkedDefinitionRevision } = file;
  const historical = version && version !== capturedVersion ? fileRevision : undefined;
  const href = guideLink(route.workspace.run, route.family.id, route.id, project.id, revision, {
    document: document ? undefined : true,
    execution: route.execution,
    definitionRevision: document ? linkedDefinitionRevision : historical,
  });
  return h(WorkspaceLink, { href }, document ? 'Standard definition' : 'Open linked Markdown');
}
