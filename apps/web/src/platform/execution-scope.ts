import {
  createContext,
  createElement as h,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { type ExecutionReference } from '../../../../packages/coordination/src/execution-resources.js';
import {
  useWorkspaceRoute,
  type CommandBinding,
  type CommandState,
} from '../../../../packages/ui/src/index.js';
import { useResource } from './resource.js';
import { usePlatformSession } from './session.js';
import { useExecutionChanges } from './execution-changes.js';
import { useBrowserPlatform } from './browser-platform.js';
import type { AgentRunSource } from './agent-run-source.js';

type ExecutionScopeProps = { binding: CommandBinding; source: AgentRunSource };
type ExecutionSelectionProps = ExecutionScopeProps & {
  location: string;
  root?: string;
  collection?: string;
};
const scopeContext = createContext<ReturnType<typeof useExecutionSelection> | undefined>(undefined);

/** Reset run selection whenever the selected journal collection changes. */
export function ExecutionScope(props: PropsWithChildren<ExecutionScopeProps>) {
  const { project } = usePlatformSession();
  const { path: location } = useWorkspaceRoute();
  const root = project && '/projects/' + encodeURIComponent(project.id);
  const collection = root && props.source.collection(root, location);
  return h(ExecutionSelection, {
    ...props,
    root,
    collection,
    location,
    key: collection ?? props.source.path,
  });
}

function ExecutionSelection({ children, ...props }: PropsWithChildren<ExecutionSelectionProps>) {
  return h(scopeContext.Provider, { value: useExecutionSelection(props) }, children);
}

/** Share only the run reference and refresh signal across independently mounted panels. */
export function useExecution() {
  const scope = useContext(scopeContext);
  if (!scope) throw new Error('Execution display requires its workspace scope');
  return scope;
}

function useExecutionSelection(props: ExecutionSelectionProps) {
  const { binding, source, collection, location } = props;
  const { project } = usePlatformSession();
  const command = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  useRefreshAfterDelivery(project?.id, command);
  const { label, notice } = source;
  const selectedCommand = source.command(command, location) ? command : undefined;
  const choice = useExecutionChoice(selectedCommand);
  const { updates, refresh, history } = useExecutionHistory(notice, collection, selectedCommand);
  const entries = history.value?.entries;
  const view = selectExecution(collection, selectedCommand, entries, choice.selected);
  return {
    ...props,
    project,
    label,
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

function useExecutionHistory(notice: string, collection?: string, command?: CommandState) {
  const updates = useExecutionChanges(notice, collection);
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
