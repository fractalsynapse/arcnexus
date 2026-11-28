import { createElement as h } from 'react';
import { SelectField } from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';
import { runLabel } from './recorded-time.js';

/** Choose a retained execution without fetching any of its details in the heading. */
export function ExecutionSelector() {
  const { project, entries = [], selected, select, history, label } = useExecution();
  if (!project) return null;
  if (history.error) return h('small', { role: 'status' }, 'Run history unavailable');
  return h(SelectField<string>, {
    label: label.title + ' run',
    value: selected,
    options: [
      { value: '', label: 'Latest run' },
      ...entries.map(({ execution, startedAt }, index) => ({
        value: execution,
        label: runLabel(startedAt, entries.length - index),
      })),
    ],
    onChange: select,
    hideLabel: true,
  });
}
