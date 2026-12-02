import {
  createContext,
  createElement as h,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { type ExecutionReference } from '../../../../packages/coordination/src/execution-resources.js';
import { useWorkspaceRoute, type CommandState } from '../../../../packages/ui/src/index.js';
import { commandStatus, waitingGate } from './command-stream.js';
import { useExecutionReceipt } from './execution-receipt.js';
import { useResource } from './resource.js';
import type { Project } from './session.js';
import { useLinkedProject } from './linked-project.js';
import { executionAddress, executionPath, executionRoute } from './execution-route.js';
import { useExecutionChanges } from './execution-changes.js';
import { useTimeline } from './use-timeline.js';
import type { AgentRunSource } from './agent-run-source.js';

import type { WebCommands } from '../plugins/command-binding-plugin.js';

type ExecutionScopeProps = { binding: WebCommands; source: AgentRunSource };
type ExecutionSelectionProps = ExecutionScopeProps & {
  location: string;
  project?: Project;
  selected?: string;
  requested?: string;
  goal?: string;
  root?: string;
  collection?: string;
};
const scopeContext = createContext<ReturnType<typeof useExecutionSelection> | undefined>(undefined);

/** Bind every projection to the linked run or the current project collection. */
export function ExecutionScope(props: PropsWithChildren<ExecutionScopeProps>) {
  const { path: location } = useWorkspaceRoute();
  const address = executionAddress(location);
  const linked = address.execution || address.receipt || address.goal ? address.project : undefined;
  const project = useExecutionProject(location, linked);
  const selected = linked && project ? address.execution : undefined;
  const root = project && '/projects/' + encodeURIComponent(project.id);
  const collection = root && props.source.collection(root, location);
  return h(ExecutionSelection, {
    ...props,
    root,
    collection,
    location,
    project,
    selected,
    requested: linked && project && !selected ? address.receipt : undefined,
    goal: linked && project ? address.goal : undefined,
    key: collection ?? props.source.path,
  });
}

/** Switch the project when following a link, and release the pin on deliberate project changes. */
function useExecutionProject(location: string, linked?: string) {
  const { open } = useWorkspaceRoute();
  const { project } = useLinkedProject(location, linked);
  const current = project?.id;
  const previous = useRef<{ location: string; project?: string }>(undefined);
  useEffect(() => {
    const before = previous.current;
    previous.current = { location, project: current };
    if (linked && before?.location === location && before.project !== current && current !== linked)
      open?.(executionRoute(location));
  }, [current, linked, location, open]);
  return linked && linked !== current ? undefined : project;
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
  const { binding, source, collection, location, selected, requested, root } = props;
  const command = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const selectedCommand = source.command(command, location) ? command : undefined;
  const history = useExecutionHistory(source.notice, collection, selectedCommand);
  const entries = history.history.value?.entries;
  const linkedReceipt = useExecutionReceipt(requested ? root : undefined, undefined, requested);
  const pin = selected ?? linkedReceipt?.execution ?? (requested || props.goal ? null : undefined);
  const view = selectExecution(collection, selectedCommand, entries, pin);
  const exact = useExactExecution(source.exactReceipt, requested ? undefined : root, view);
  const receipt = displayedReceipt(view, linkedReceipt ?? exact.receipt);
  return {
    ...props,
    ...history,
    label: source.label,
    entries,
    ...view,
    ...scopedCommand(binding, view, selectedCommand, receipt),
    timeline: exact.timeline,
    refresh: refreshExecution(view, history.refresh, exact.refresh, linkedReceipt?.version),
  };
}

function refreshExecution(
  view: ReturnType<typeof selectExecution>,
  history: string,
  exact?: string,
  version?: string,
) {
  if (version) return [version, exact].join(':');
  return exact ?? (view.active ? history : (view.recorded?.updatedAt ?? undefined));
}

function useExactExecution(
  exact: boolean | undefined,
  root: string | undefined,
  { execution, events }: ReturnType<typeof selectExecution>,
) {
  const receipt = useExecutionReceipt(root, execution);
  const path = exact && events ? events + '/events' : undefined;
  const timeline = useTimeline(path, true);
  const refresh = exact
    ? [receipt?.version, timeline.frames.at(-1)?.sequence].join(':')
    : undefined;
  return { receipt, timeline: path ? timeline : undefined, refresh };
}

function displayedReceipt(
  view: ReturnType<typeof selectExecution>,
  receipt?: ReturnType<typeof useExecutionReceipt>,
) {
  if (
    !receipt ||
    !view.execution ||
    receipt.execution === view.execution ||
    view.recorded?.active ||
    receipt.retryable
  )
    return receipt;
}

function scopedCommand(
  binding: WebCommands,
  view: ReturnType<typeof selectExecution>,
  selected?: CommandState,
  receipt?: ReturnType<typeof useExecutionReceipt>,
) {
  const live = receipt
    ? {
        status: commandStatus(receipt, false),
        gate: waitingGate(receipt, true),
        execution: receipt.execution ?? undefined,
        supported: [],
      }
    : selected?.execution === view.execution
      ? selected
      : undefined;
  return {
    live,
    receipt,
    exact: receipt && binding.receiptActions?.(receipt.id),
    active: receipt ? receipt.state !== 'finished' : view.active,
  };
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
  selected?: string | null,
) {
  const running = command?.canCancel ? command.execution : undefined;
  const execution = selected === null ? undefined : selected || running || entries?.[0]?.execution;
  const recorded = entries?.find((entry) => entry.execution === execution);
  const preparing = !selected && command?.status === 'Active' && !running;
  const active = Boolean(recorded?.active || (execution && execution === running));
  const events =
    !preparing && collection && execution && (recorded || running === execution)
      ? executionPath(collection, execution)
      : undefined;
  const missing = Boolean(selected && entries && !recorded && selected !== running);
  return { execution, recorded, active, events, detail: recorded ? events : undefined, missing };
}
