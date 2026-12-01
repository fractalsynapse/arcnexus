import { createElement as h, useDeferredValue, useState } from 'react';
import {
  CheckboxField,
  FileTree,
  SearchField,
  WorkspaceLink,
} from '../../../../packages/ui/src/index.js';
import {
  executionFilePaths,
  executionFilesRoute,
  type ExecutionFilePaths,
} from '../../../../packages/coordination/src/execution-resources.js';
import { useExecution } from './execution-scope.js';
import { useResource } from './resource.js';
import { runFileLink } from './run-route.js';

type TreeProps = ExecutionFilePaths & {
  project: string;
  execution: string;
  filter: string;
  repository: boolean;
};

/** Browse committed files and the changed paths recorded by this execution. */
export function RunFiles() {
  const { project, detail, execution, refresh, recorded } = useExecution();
  const [repository, setRepository] = useState(false);
  const [search, setSearch] = useState('');
  const filter = useDeferredValue(search.trim().toLowerCase());
  const files = useResource<unknown>(
    detail && detail + executionFilesRoute + (repository ? '?repository=true' : ''),
    refresh,
    recorded?.attempt,
  );
  const snapshot = executionFilePaths.safeParse(files.value).data;
  const error =
    files.error ??
    (!snapshot && files.value !== undefined ? 'The recorded file list is unavailable.' : undefined);
  if (!project || !execution || !detail) return h('p', null, 'Files appear after the run starts.');
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(FileFilters, { search, setSearch, repository, setRepository }),
    error && h('p', { role: 'alert' }, error),
    snapshot
      ? h(RunFileTree, { ...snapshot, project: project.id, execution, filter, repository })
      : !error && h('p', { role: 'status' }, 'Loading recorded files…'),
  );
}

function FileFilters({
  search,
  setSearch,
  repository,
  setRepository,
}: {
  search: string;
  setSearch(value: string): void;
  repository: boolean;
  setRepository(value: boolean): void;
}) {
  return h(
    'div',
    { className: 'arc-lane-filters' },
    h(SearchField, { label: 'Search files', value: search, onChange: setSearch }),
    h(CheckboxField, {
      label: 'Show full repository',
      checked: repository,
      onChange: setRepository,
    }),
  );
}

function RunFileTree({ paths, changed, project, execution, filter, repository }: TreeProps) {
  const changes = new Set(changed);
  const files = paths.filter((path) => path.toLowerCase().includes(filter)).sort();
  const label = repository ? 'Repository files' : 'Changed files';
  return h(FileTree, {
    root: '.',
    label,
    filter: filter || undefined,
    files: files.map((path) => ({
      path,
      id: path,
      changed: changes.has(path),
      content: h(
        WorkspaceLink,
        { href: runFileLink(project, execution, path, repository) },
        path.split('/').at(-1),
      ),
    })),
  });
}
