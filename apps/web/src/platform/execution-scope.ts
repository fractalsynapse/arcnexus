import {
  createContext,
  createElement as h,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import {
  executionResource,
  type ExecutionPhase,
  type ExecutionReference,
} from '../../../../packages/coordination/src/execution-resources.js';
import type { CommandBinding, CommandState } from '../../../../packages/ui/src/index.js';
import { useResource } from './resource.js';
import { usePlatformSession } from './session.js';
import { useExecutionChanges } from './execution-changes.js';
import { useBrowserPlatform } from './browser-platform.js';

export const executionLabels = {
  plan: { title: 'Plan', actor: 'Planner', events: 'Planning events' },
  architect: { title: 'Architect', actor: 'Architect', events: 'Architecture events' },
} as const;
type ExecutionScopeProps = { binding: CommandBinding; phase: ExecutionPhase };
const scopeContext = createContext<ReturnType<typeof useExecutionSelection> | undefined>(undefined);

/** Reset run selection when the project or process changes. */
export function ExecutionScope(props: PropsWithChildren<ExecutionScopeProps>) {
  const { project } = usePlatformSession();
  return h(ExecutionSelection, { ...props, key: JSON.stringify([project?.id, props.phase]) });
}

function ExecutionSelection({ children, ...props }: PropsWithChildren<ExecutionScopeProps>) {
  return h(scopeContext.Provider, { value: useExecutionSelection(props) }, children);
}

/** Share only the run reference and refresh signal across independently mounted panels. */
export function useExecution() {
  const scope = useContext(scopeContext);
  if (!scope) throw new Error('Execution display requires its workspace scope');
  return scope;
}

function useExecutionSelection({ binding, phase }: ExecutionScopeProps) {
  const { project } = usePlatformSession();
  const command = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  useRefreshAfterDelivery(project?.id, command);
  const label = executionLabels[phase];
  const phaseCommand = command.command === label.title ? command : undefined;
  const choice = useExecutionChoice(phaseCommand);
  const root = project && '/projects/' + encodeURIComponent(project.id);
  const collection = root && root + '/' + executionResource(phase);
  const { updates, refresh, history } = useExecutionHistory(phase, collection, phaseCommand);
  const entries = history.value?.entries;
  const view = selectExecution(collection, phaseCommand, entries, choice.selected);
  return {
    project,
    binding,
    root,
    phase,
    label,
    collection,
    history,
    entries,
    ...choice,
    ...view,
    command,
    updates,
    refresh: view.active ? refresh : (view.recorded?.updatedAt ?? undefined),
  };
}

function useRefreshAfterDelivery(project?: string, command?: CommandState) {
  const { session } = useBrowserPlatform();
  const completed = command?.status === 'Completed' ? command.requestId : undefined;
  useEffect(() => {
    if (project && completed) void session.refreshRevision();
  }, [session, project, completed]);
}

function useExecutionHistory(phase: ExecutionPhase, collection?: string, command?: CommandState) {
  const updates = useExecutionChanges(phase, collection);
  const refresh = [command?.requestId, command?.execution, command?.status, updates.epoch].join(
    ':',
  );
  return {
    updates,
    refresh,
    history: useResource<{ entries: ExecutionReference[] }>(collection, refresh),
  };
}

function selectExecution(
  collection: string | undefined,
  command: CommandState | undefined,
  entries: ExecutionReference[] | undefined,
  selected: string,
) {
  const running = command?.canCancel ? command.execution : undefined;
  const execution = selected || running || entries?.[0]?.execution;
  const recorded = entries?.find((entry) => entry.execution === execution);
  const preparing = !selected && command?.status === 'Active' && !running;
  const active = Boolean(recorded?.active || (execution && execution === running));
  const events =
    !preparing && collection && execution
      ? collection + '/' + encodeURIComponent(execution)
      : undefined;
  return { execution, recorded, active, events, detail: recorded ? events : undefined };
}

function useExecutionChoice(command?: CommandState) {
  const [selected, select] = useState('');
  useEffect(() => {
    if (command?.canCancel) select('');
  }, [command?.canCancel, command?.requestId]);
  return { selected, select };
}
