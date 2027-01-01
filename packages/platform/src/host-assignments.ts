import { compareWorkflowOffers } from '../../coordination/src/workflow-priority.js';
import type { Context } from 'cordis';
import type { WorkflowRequests } from '../../coordination/src/index.js';
import { onProjectSettingsChanged } from './settings-events.js';

interface Binding {
  operator: string;
  assigned(provider: string): string[];
}

/** Route only a pinned project identity to its designated admitted launcher. */
export function hostAssignments(
  catalog: Context['catalog'],
  requests: WorkflowRequests,
  binding: Binding,
) {
  return (provider: string, signal: AbortSignal) =>
    assignmentStream(catalog, requests, binding, provider, signal);
}

type Assignments = Awaited<ReturnType<typeof currentAssignments>>;

async function* assignmentStream(
  catalog: Context['catalog'],
  requests: WorkflowRequests,
  binding: Binding,
  provider: string,
  signal: AbortSignal,
): AsyncGenerator<Assignments[number], void, unknown> {
  const remotes = new Set(binding.assigned(provider));
  while (!signal.aborted) {
    const keep = yield* assignmentWindow(catalog, requests, binding.operator, remotes, signal);
    if (!keep) return;
  }
}

async function* assignmentWindow(
  catalog: Context['catalog'],
  requests: WorkflowRequests,
  operator: string,
  remotes: Set<string>,
  signal: AbortSignal,
): AsyncGenerator<Assignments[number], boolean, unknown> {
  const notices = await requests.watch([...remotes], signal);
  const changed = settingsChange();
  const off = onProjectSettingsChanged(changed.wake);
  try {
    for (const assignment of await currentAssignments(catalog, requests, remotes, operator)) {
      if (signal.aborted) return false;
      yield assignment;
    }
    const raced = await nextOrChange(notices, changed.promise);
    return raced === undefined || !raced.done;
  } finally {
    off();
    await notices.return?.();
  }
}

async function currentAssignments(
  catalog: Context['catalog'],
  requests: WorkflowRequests,
  remotes: Set<string>,
  operator: string,
) {
  const assignments = [];
  for (const { id, remote } of await catalog.list(operator)) {
    if (!remotes.has(remote)) continue;
    for (const assignment of await requests.loadAssignments(remote)) {
      const concurrency = await catalog.agentConcurrency(operator, id);
      assignments.push({ project: id, ...assignment, ...concurrency });
    }
  }
  return assignments.sort(compareWorkflowOffers);
}

function settingsChange() {
  let wake!: () => void;
  const promise = new Promise<void>((resolve) => {
    wake = resolve;
  });
  return { promise, wake: () => wake() };
}

async function nextOrChange<T>(
  iterator: AsyncIterator<T>,
  changed: Promise<void>,
): Promise<{ done?: boolean } | undefined> {
  return Promise.race([
    iterator.next().then((result) => ({ done: result.done })),
    changed.then(() => undefined),
  ]);
}
