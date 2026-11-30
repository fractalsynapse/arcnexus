import { textChanges } from './line-changes.js';
import type { DiffLine } from './line-changes.js';
import { createElement as h, useState, type ReactNode } from 'react';
import { Button } from '../controls/button.js';
import { Tabs } from '../controls/tabs.js';
import type { DiffSelection } from './diff-selection.js';

export interface FileDelta {
  path: string;
  before: string | null;
  after: string | null;
}

export type FileContentRenderer = (path: string, content: string) => ReactNode;

type ViewOptions = { renderContent?: FileContentRenderer };

/** Show the same color-coded diff with a file selector only for a collection. */
export function DiffView({ file, files, ...options }: DiffSelection<FileDelta> & ViewOptions) {
  return file ? h(FileViews, { file, ...options }) : h(FileComparison, { files, ...options });
}

function FileComparison({ files, ...options }: { files: readonly FileDelta[] } & ViewOptions) {
  const [selected, select] = useState('');
  const current = files.find((file) => file.path === selected) ?? files[0];
  if (!current) return h('p', null, 'No changes recorded.');
  return h(
    'div',
    { className: 'arc-diff' },
    fileSelection(files, current.path, select),
    h(FileViews, { file: current, ...options }),
  );
}

function fileSelection(
  files: readonly FileDelta[],
  selected: string,
  select: (path: string) => void,
) {
  return h(
    'ul',
    { className: 'arc-diff-files', 'aria-label': 'Changed files' },
    files.map(({ path }) =>
      h(
        'li',
        { key: path },
        h(
          Button,
          { variant: 'plain', 'aria-pressed': path === selected, onClick: () => select(path) },
          path,
        ),
      ),
    ),
  );
}

type FileDisplay = { file: FileDelta } & ViewOptions;

function FileViews({ file, renderContent }: FileDisplay) {
  const diff = h(DiffContent, { file });
  return renderContent
    ? h(Tabs, {
        key: file.path,
        label: 'File view',
        sections: [
          { title: 'Diff', content: diff },
          {
            title: 'Content',
            content: h(FullFile, { file, renderContent }),
          },
        ],
      })
    : diff;
}

function FullFile({ file, renderContent }: FileDisplay & { renderContent: FileContentRenderer }) {
  const content = file.after ?? file.before ?? '';
  return h(
    'section',
    {
      className: 'arc-diff-content arc-file-preview',
      'aria-label': 'Full contents of ' + file.path,
    },
    file.after === null &&
      h('p', null, 'This proposal removes the file. Showing its previous contents.'),
    renderContent(file.path, content),
  );
}

function DiffContent({ file }: FileDisplay) {
  const before = file.before ?? '';
  const after = file.after ?? '';
  if (before === after) {
    if (file.before === file.after) return h('p', null, 'No changes for this revision.');
    return h('p', null, file.before === null ? 'Empty file added.' : 'Empty file removed.');
  }
  const lines = textChanges(before, after);
  return h(
    'pre',
    {
      className: 'arc-diff-content arc-diff-lines arc-numbered-diff',
      'aria-label': 'Changes for ' + file.path,
    },
    lines.map(renderLine),
  );
}

function renderLine([kind, text, before, after]: DiffLine, index: number) {
  const props = { key: index, 'data-change': kind };
  if (kind === 'hunk') return h('span', props, text);
  return h(
    'span',
    { ...props, className: 'arc-diff-row' },
    lineNumber(before),
    lineNumber(after),
    h('span', { className: 'arc-diff-code' }, text + '\n'),
  );
}

function lineNumber(value?: number) {
  return h('span', { className: 'arc-diff-number', 'aria-hidden': true }, value);
}
