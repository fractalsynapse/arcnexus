import { createElement as h, type ReactElement } from 'react';
import { DialogButton, FileTree } from '../../../../packages/ui/src/index.js';
import { executionFileRoute } from '../../../../packages/coordination/src/execution-resources.js';
import { OutcomeFileReader } from './outcome-file-reader.js';

type File = { path: string; key: string };
export type OutcomeFileScope = { detail: string; sequence?: string };

/** Reuse the guide explorer's tree for an explicit list of retained file references. */
export function OutcomeFileExplorer({
  files,
  scope,
  label,
}: {
  files: readonly (string | File)[];
  scope: OutcomeFileScope;
  label: string;
}): ReactElement {
  const entries = new Map(
    files.map((file) =>
      typeof file === 'string' ? [file, { path: file, key: file }] : [file.key, file],
    ),
  );
  return h(FileTree, {
    root: '.',
    filter: entries.size === 1 ? label : undefined,
    label,
    files: [...entries.values()].map((file) => ({
      id: file.key,
      path: file.path,
      changed: false,
      content: fileRow(file, scope),
    })),
  });
}

function fileRow({ path, key }: File, { detail, sequence }: OutcomeFileScope) {
  const query = new URLSearchParams({ file: key });
  if (sequence) query.set('sequence', sequence);
  return h(DialogButton, {
    title: path,
    label: path.split('/').at(-1) ?? path,
    accessibleLabel: 'Read ' + path,
    buttonIcon: 'file',
    className: 'arc-outcome-file-button',
    expandable: true,
    children: h(OutcomeFileReader, { address: detail + executionFileRoute + '?' + query }),
  });
}
