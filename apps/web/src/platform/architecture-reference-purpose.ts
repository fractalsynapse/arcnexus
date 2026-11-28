import { createElement as h } from 'react';
import { CommitLink, DialogButton, MarkdownView } from '../../../../packages/ui/src/index.js';
import type { FileDocument } from '../../../../packages/data/src/file-data.js';
import { useFileScope } from './file-scope.js';
import { useResource } from './resource.js';

export type PurposeFamily = 'operations' | 'standards';

/** Resolve a referenced purpose only when the operator opens its dialog. */
export function ArchitectureReferencePurpose({
  family,
  id,
}: {
  family: PurposeFamily;
  id: string;
}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return null;
  return h(DialogButton, {
    icon: 'info',
    title: 'Purpose of ' + id,
    children: h(ReferencePurposeText, { family, id }),
  });
}

function ReferencePurposeText({ family, id }: { family: PurposeFamily; id: string }) {
  const { project, revision, pinned } = useFileScope();
  const base =
    project &&
    '/projects/' + encodeURIComponent(project.id) + '/' + family + '/' + encodeURIComponent(id);
  const result = useResource<FileDocument>(referencePath(base, revision));
  const purpose = result.value?.entry.description;
  const fromCapture = result.value && !purpose && pinned !== revision ? pinned : undefined;
  const captured = useResource<FileDocument>(referencePath(base, fromCapture));
  if (result.error)
    return h('p', { role: 'alert' }, 'This reference could not be read at the selected revision.');
  if (!result.value || (fromCapture && !captured.value && !captured.error))
    return h('p', { role: 'status' }, 'Loading purpose…');
  if (purpose) return h(MarkdownView, { content: purpose, message: true });
  const capturePurpose = captured.value?.entry.description;
  if (capturePurpose)
    return h(
      'div',
      { className: 'arc-platform-stack' },
      h(
        'p',
        { className: 'arc-form-hint' },
        'Purpose at captured revision ',
        h(CommitLink, { remote: project?.remote, revision: pinned }),
      ),
      h(MarkdownView, { content: capturePurpose, message: true }),
    );
  return h('p', null, 'No purpose is recorded for this reference.');
}

function referencePath(base?: string, revision?: string) {
  return base && revision ? base + '?' + new URLSearchParams({ revision }) : undefined;
}
