import { createElement as h, type ComponentType } from 'react';
import { ExecutionMetrics, type ExecutionMeasurements } from './execution-metrics.js';
import { useResource } from './resource.js';
import { useExecution } from './execution-scope.js';

type Scope = ReturnType<typeof useExecution>;
type Project = NonNullable<Scope['project']>;
export type ExecutionOutcomeProps<T> = {
  value: T;
  remote: Project['remote'];
  project: string;
  revision?: string;
};

type DisplayProps<T> =
  | { kind: 'metrics'; outcome?: never }
  | { kind: 'outcome'; outcome: ComponentType<ExecutionOutcomeProps<T>> };

/** Mount one projection against the stable execution selected for the current project. */
export function ExecutionDisplay<T>(props: DisplayProps<T>) {
  const { project, history, execution, detail, refresh, recorded, updates, label, missing } =
    useExecution();
  const path = detail && detail + '/' + props.kind;
  const result = useResource<T & ExecutionMeasurements>(path, refresh, recorded?.attempt);
  const unavailable = history.error ?? result.error;
  const description = label.actor + ' ' + props.kind;
  if (!project) return h('p', null, 'Select a project to view ' + description + '.');
  if (missing) return null;
  if (unavailable) return h('p', { role: 'alert' }, unavailable);
  if (history.value && !execution)
    return h('p', null, 'No recorded ' + label.title + ' execution.');
  if (!result.value || !detail) return h('p', { role: 'status' }, 'Loading ' + description + '…');
  return props.kind === 'outcome'
    ? h(props.outcome, {
        value: result.value,
        remote: project.remote,
        project: project.id,
        revision: recorded?.revision,
      })
    : h(ExecutionMetrics, {
        key: JSON.stringify([detail, recorded?.attempt]),
        label: label.title,
        value: result.value,
        path: detail,
        refresh,
        running: recorded?.active && !updates.disconnected,
      });
}
