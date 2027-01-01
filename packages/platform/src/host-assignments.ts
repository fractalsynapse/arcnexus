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
  return async function* (provider: string, signal: AbortSignal) {
    const remotes = new Set(binding.assigned(provider));
    while (!signal.aborted) {
      const notices = await requests.watch([...remotes], signal);
      let wake!: () => void;
      const changed = new Promise<void>((resolve) => {
        wake = resolve;
      });
      const off = onProjectSettingsChanged(() => wake());
      try {
        for (;;) {
          const assignments = [];
          for (const { id, remote } of await catalog.list(binding.operator)) {
            if (!remotes.has(remote)) continue;
            for (const assignment of await requests.loadAssignments(remote)) {
              const concurrency = await catalog.agentConcurrency(binding.operator, id);
              assignments.push({ project: id, ...assignment, ...concurrency });
            }
          }
          for (const assignment of assignments.sort(compareWorkflowOffers)) {
            if (signal.aborted) return;
            yield assignment;
          }
          const raced = await Promise.race([
            notices.next().then((result) => ({ result })),
            changed.then(() => undefined),
          ]);
          if (!raced) break;
          if (raced.result.done) return;
        }
      } finally {
        off();
        await notices.return?.();
      }
    }
  };
}
