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
import { architectFilesPath, fileRoute, guideName, planFilesPath } from './guide.js';
import { FileScope, useFileScope } from './file-scope.js';

function fileWorkspace(phase: 'plan' | 'architect') {
  const plan = phase === 'plan';
  const path = plan ? planFilesPath : architectFilesPath;
  const label = plan ? 'Plan file' : 'Architect file';
  return {
    inject: ['ui', 'webCommands'],
    /** Compose the dedicated file route from the same registry and panel shells. */
    apply(context: Context) {
      context.effect(() =>
        context.ui.register({
          path,
          parent: '/' + phase + '/',
          label,
          defaultColumns: 2,
          match: (link) => fileRoute(link)?.phase === phase,
          title: () => h(FileTitle, { label }),
          scope: FileScope,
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

export const planFilePlugin = fileWorkspace('plan');
export const architectFilePlugin = fileWorkspace('architect');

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
