import { createElement as h } from 'react';
import type { Context } from 'cordis';
import { ActiveProject } from './active-project.js';
import { ProjectManager } from './project-manager.js';
import type { BrowserPlatform } from './browser-platform.js';
import type { Project } from './project-session.js';
import type { UiRegistry } from '../../../../packages/ui/src/index.js';
import { fileWorkspacePath } from './guide.js';

function selectInitialProject({ gateway, session }: BrowserPlatform) {
  const initial = session.getSnapshot();
  const controller = new AbortController();
  if (!initial.project)
    void gateway.read<{ entries: Project[] }>('/projects', { signal: controller.signal }).then(
      ({ entries }) => {
        const linked =
          globalThis.window && new URLSearchParams(window.location.search).has('project');
        if (
          !linked &&
          entries.length === 1 &&
          initial === session.getSnapshot() &&
          !controller.signal.aborted
        )
          session.select(entries[0]);
      },
      () => {},
    );
  return () => controller.abort();
}

function followProjectRevision({ session }: BrowserPlatform, ui: UiRegistry) {
  let selected: string | undefined;
  const syncSelection = () => {
    const id = session.getSnapshot().project?.id;
    if (selected === id) return;
    selected = id;
    void session.refreshRevision();
  };
  const onFocus = () => {
    if (
      !ui
        .workspaces()
        .some(
          ({ parent, path, match }) =>
            parent && path === fileWorkspacePath({ path: parent }) && match?.(window.location.href),
        )
    )
      void session.refreshRevision();
  };
  const unsubscribe = session.subscribe(syncSelection);
  syncSelection();
  globalThis.window?.addEventListener('focus', onFocus);
  return () => {
    unsubscribe();
    globalThis.window?.removeEventListener('focus', onFocus);
  };
}

export const projectManagementPlugin = {
  inject: ['ui', 'webPlatform'],
  /** Pair the project manager's header entry with its composition-scoped selection. */
  apply(context: Context) {
    context.effect(() => selectInitialProject(context.webPlatform));
    context.effect(() => followProjectRevision(context.webPlatform, context.ui));
    context.effect(() => context.ui.registerHeaderControl('projects', h(ProjectManager)));
    context.effect(() =>
      context.ui.registerWorkspaceContext(h('span', { role: 'status' }, h(ActiveProject))),
    );
  },
};
