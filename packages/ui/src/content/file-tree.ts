import { createElement as h, useState } from 'react';
import { Icon } from '../controls/icon.js';
import { FileTreeBranch } from './file-tree-branch.js';
import { fileTree, type TreeFile } from './file-tree-model.js';

interface FileTreeProps {
  root: string;
  label: string;
  files: readonly TreeFile[];
  filter?: string;
}

/** Show a rooted file hierarchy with independent browse and filter expansion state. */
export function FileTree({ root, label, files, filter }: FileTreeProps) {
  const { open, toggle } = useFolderExpansion(filter);
  const node = fileTree(files);
  return h(
    'section',
    { className: 'arc-file-tree', 'aria-label': label },
    h(
      'header',
      null,
      h(Icon, { name: 'folder' }),
      h('code', null, root),
      h(
        'small',
        { role: 'status' },
        node.count + (node.count === 1 ? ' file' : ' files'),
        node.changed > 0 && ' · ' + node.changed + ' changed',
      ),
    ),
    node.count
      ? h(FileTreeBranch, { node, label, open, toggle })
      : h('p', { role: 'status' }, 'No files match these filters.'),
  );
}

function useFolderExpansion(filter?: string) {
  const [browse, setBrowse] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<{ filter: string; paths: ReadonlySet<string> }>();
  const hidden = collapsed?.filter === filter ? collapsed?.paths : undefined;
  const open = (path: string) => (filter ? !hidden?.has(path) : browse.has(path));
  const toggle = (path: string) => {
    if (filter) setCollapsed({ filter, paths: flip(hidden, path) });
    else setBrowse((previous) => flip(previous, path));
  };
  return { open, toggle };
}

function flip(paths: ReadonlySet<string> | undefined, path: string) {
  const next = new Set(paths);
  if (!next.delete(path)) next.add(path);
  return next;
}
