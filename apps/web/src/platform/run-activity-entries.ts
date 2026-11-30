import type { TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';

/** Use each call's own scope and event position when grouping it into agent activity. */
export function runActivityEntries(
  frames: readonly TimelineFrame[],
  entries: readonly TimelineEntry[],
) {
  const bySequence = new Map<string, TimelineEntry>();
  const times = new Map(frames.map(({ sequence, timestamp }) => [sequence, timestamp]));
  for (const entry of entries) {
    const previous = bySequence.get(entry.key);
    bySequence.set(entry.key, { ...entry, operations: previous?.operations ?? [] });
    for (const operation of entry.operations) {
      const { sequence, actor } = operation;
      const row = bySequence.get(sequence) ?? {
        key: sequence,
        timestamp: times.get(sequence) ?? null,
        actor,
        operations: [],
      };
      row.actor ??= actor;
      row.operations.push(operation);
      bySequence.set(sequence, row);
    }
  }
  return bySequence;
}
