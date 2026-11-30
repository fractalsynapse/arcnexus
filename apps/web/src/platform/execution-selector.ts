import { createElement as h } from 'react';
import { SelectField, useWorkspaceRoute } from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';
import { executionRoute } from './execution-route.js';
import type { ExecutionReference } from '../../../../packages/coordination/src/execution-resources.js';
import { labeledRuns } from './recorded-time.js';

/** Choose a retained execution without fetching any of its details in the heading. */
export function ExecutionSelector() {
  const {
    project,
    entries = [],
    selected,
    source,
    history,
    label,
    location,
    missing,
  } = useExecution();
  const { open } = useWorkspaceRoute();
  if (!project) return null;
  if (history.error) return h('small', { role: 'status' }, 'Run history unavailable');
  return h(SelectField<string>, {
    label: label.title + ' run',
    value: selected ?? '',
    options: runOptions(entries, selected, missing),
    onChange: (id) =>
      open?.(executionRoute(location === '/' ? source.path : location, project.id, id)),
    hideLabel: true,
  });
}

function runOptions(entries: readonly ExecutionReference[], selected?: string, missing?: boolean) {
  const options = labeledRuns(entries).map(({ id, label }) => ({ value: id, label }));
  if (selected && !options.some(({ value }) => value === selected))
    options.unshift({
      value: selected,
      label: missing ? 'Run unavailable' : 'Loading selected run…',
    });
  return [{ value: '', label: 'Latest run' }, ...options];
}
