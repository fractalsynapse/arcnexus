import { createElement as h, type ReactElement } from 'react';
import { Icon } from '../controls/icon.js';
import type { TreeFolder } from './file-tree-model.js';

interface BranchProps {
  node: TreeFolder;
  label?: string;
  open(path: string): boolean;
  toggle(path: string): void;
}

/** Give each matching directory a native keyboard-accessible disclosure and keep leaf links intact. */
export function FileTreeBranch({ node, label, open, toggle }: BranchProps): ReactElement {
  return h(
    'ul',
    { className: 'arc-file-branches', 'aria-label': label },
    [...node.folders.values()].map((child) => {
      const expanded = open(child.path);
      return h(
        'li',
        { key: child.path },
        h(
          'button',
          {
            type: 'button',
            className: 'arc-file-folder',
            'aria-expanded': expanded,
            onClick: () => toggle(child.path),
          },
          h(Icon, { name: 'down' }),
          h(Icon, { name: 'folder' }),
          h('span', null, child.name),
          h('small', null, child.count + (child.count === 1 ? ' file' : ' files')),
          child.changed > 0 &&
            h('small', { className: 'arc-file-changed' }, child.changed + ' changed'),
        ),
        expanded && h(FileTreeBranch, { node: child, open, toggle }),
      );
    }),
    node.files.map((file) => h('li', { key: file.id }, file.content)),
  );
}
