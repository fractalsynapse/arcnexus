import type { TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';
import { observation } from './run-observation.js';

/** Reposition calls at their original event and preserve every received model message in Audit. */
export function auditEntries(frames: readonly TimelineFrame[], entries: readonly TimelineEntry[]) {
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
      row.operations.push(operation);
      bySequence.set(sequence, row);
    }
  }
  return bySequence;
}

export function exactMessage(frame: TimelineFrame, entry?: TimelineEntry) {
  const item = observation(frame).nativeEvent?.event?.item;
  if (item?.type !== 'agent_message' || !item.text) return entry;
  return {
    ...entry,
    key: frame.sequence,
    timestamp: frame.timestamp,
    operations: entry?.operations ?? [],
    message: item.text,
  };
}
