import { createElement as h } from 'react';
import type { Context } from 'cordis';
import { useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { executionFileRoute } from '../../../../packages/coordination/src/execution-resources.js';
import type { AgentRunSource } from './agent-run-source.js';
import { ActiveProject } from './active-project.js';
import { FileBreadcrumb } from './file-breadcrumbs.js';
import { filePanels } from './file-panels.js';
import { RepositoryFilePath } from './file-path.js';
import { ExecutionScope, useExecution } from './execution-scope.js';
import { OutcomeFileReader } from './outcome-file-reader.js';
import { runExecutionLink, runFileAddress, runFilePath, runOverviewPath } from './run-route.js';

export function runFileWorkspace(source: AgentRunSource) {
  const fileSource = { ...source, exactReceipt: false };
  return {
    inject: ['ui', 'webCommands'],
    apply(context: Context) {
      context.effect(() =>
        context.ui.register({
          path: runFilePath,
          parent: runOverviewPath,
          backTarget: backToRun,
          defaultOperation: 'run',
          defaultColumns: 2,
          label: 'Run file',
          title: RunFileTitle,
          breadcrumbs: h(RunFileBreadcrumb),
          content: h(RunFilePath),
          context: h(ActiveProject),
          scope: ({ children }) =>
            h(ExecutionScope, { binding: context.webCommands, source: fileSource }, children),
        }),
      );
      for (const display of filePanels(
        h(RunFilePanel, { view: 'content' }),
        h(RunFilePanel, { view: 'changes' }),
      ))
        context.effect(() => context.ui.registerDisplay(runFilePath, display));
    },
  };
}

function backToRun(location: string) {
  const { project, execution } = runFileAddress(location);
  return project && execution ? runExecutionLink(project, execution) : runOverviewPath;
}

function RunFileTitle() {
  const { path } = useWorkspaceRoute();
  return runFileAddress(path).file?.split('/').at(-1) ?? 'Run file';
}

function RunFileBreadcrumb() {
  const { path } = useWorkspaceRoute();
  return h(FileBreadcrumb, { href: backToRun(path), parent: 'Run', current: 'File' });
}

function RunFilePath() {
  const { path } = useWorkspaceRoute();
  return h(RepositoryFilePath, { path: runFileAddress(path).file });
}

function RunFilePanel({ view }: { view: 'content' | 'changes' }) {
  const { path } = useWorkspaceRoute();
  const { detail, refresh, missing } = useExecution();
  if (missing) return h('p', { role: 'alert' }, 'The selected run is unavailable.');
  const { file, repository } = runFileAddress(path);
  if (!detail || !file) return null;
  const query = new URLSearchParams({ file });
  if (repository) query.set('repository', 'true');
  return h(OutcomeFileReader, {
    view,
    refresh,
    address: detail + executionFileRoute + '?' + query,
  });
}
