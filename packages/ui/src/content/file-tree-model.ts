import type { ReactNode } from 'react';

export interface TreeFile {
  id: string;
  path: string;
  changed: boolean;
  content: ReactNode;
}

export interface TreeFolder {
  path: string;
  name: string;
  folders: Map<string, TreeFolder>;
  files: TreeFile[];
  count: number;
  changed: number;
}

/** Preserve the caller's sort and count only matching descendants. */
export function fileTree(files: readonly TreeFile[]) {
  const root = folder('', '');
  for (const file of files) {
    let parent = root;
    for (const name of file.path.split('/').slice(0, -1)) {
      mark(parent, file.changed);
      let child = parent.folders.get(name);
      if (!child) {
        child = folder(parent.path ? parent.path + '/' + name : name, name);
        parent.folders.set(name, child);
      }
      parent = child;
    }
    mark(parent, file.changed);
    parent.files.push(file);
  }
  return root;
}

function folder(path: string, name: string): TreeFolder {
  return { path, name, count: 0, changed: 0, folders: new Map(), files: [] };
}

function mark(node: TreeFolder, changed: boolean) {
  node.count++;
  if (changed) node.changed++;
}
