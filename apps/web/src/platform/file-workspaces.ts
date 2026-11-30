import { createElement as h } from 'react';
import type { Context } from 'cordis';
import type { DisplayRegistration } from '../../../../packages/ui/src/index.js';
import { FileBreadcrumbs } from './file-breadcrumbs.js';
import { FileChanges } from './file-changes.js';
import { FileContent } from './file-content.js';
import { FileInformation } from './file-information.js';
import { FileContext } from './file-context.js';
import { FilePath } from './file-path.js';
import { FileRevisionSelector } from './file-revision-selector.js';
import {
  fileParentLink,
  fileRoute,
  fileWorkspacePath,
  guideName,
  type FileWorkspaceOptions,
} from './guide.js';
import { FileScope, useFileScope } from './file-scope.js';

export function fileWorkspace(workspace: FileWorkspaceOptions) {
  const path = fileWorkspacePath(workspace.run);
  const label = workspace.run.label.title + ' file';
  return {
    inject: ['ui', 'webCommands'],
    /** Compose the dedicated file route from the same registry and panel shells. */
    apply(context: Context) {
      context.effect(() =>
        context.ui.register({
          path,
          parent: workspace.run.path,
          backTarget: (link) => fileBackTarget(workspace, link),
          defaultOperation: workspace.command,
          label,
          defaultColumns: 2,
          match: (link) => !!fileRoute(workspace, link),
          title: () => h(FileTitle, { label }),
          scope: ({ children }) => h(FileScope, { workspace }, children),
          breadcrumbs: h(FileBreadcrumbs),
          titleAction: h(FileRevisionSelector),
          context: h(FileContext, { binding: context.webCommands }),
          content: h(FilePath),
        }),
      );
      for (const display of fileDisplays)
        context.effect(() => context.ui.registerDisplay(path, display));
    },
  };
}

function fileBackTarget(workspace: FileWorkspaceOptions, path: string) {
  const route = fileRoute(workspace, path);
  return route ? fileParentLink(route) : workspace.run.path;
}

function FileTitle({ label }: { label: string }) {
  const { detail } = useFileScope();
  return detail.value ? guideName(detail.value.entry) : label;
}

const fileDisplays = [
  {
    id: 'information',
    label: 'File information',
    content: h(FileInformation),
    defaultRegion: 'top',
  },
  { id: 'content', label: 'Content', content: h(FileContent) },
  { id: 'changes', label: 'Changes', content: h(FileChanges), defaultRegion: 1 },
] satisfies DisplayRegistration[];
