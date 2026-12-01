import type { TaskSession } from './services.js';

/** Accept only the terminal kinds that mean the child position actually completed. */
export function completedChild(
  parent: TaskSession,
  goal: string,
  scope: string,
  kinds: readonly string[],
) {
  const terminal = parent.childOutcome?.(goal, scope);
  if (!terminal || !kinds.includes(terminal.kind)) return undefined;
  parent.record({
    phase: 'planning',
    message: `Reused completed child outcome for ${scope}: ${terminal.kind}`,
    evidence: terminal.evidence,
  });
  return terminal;
}
