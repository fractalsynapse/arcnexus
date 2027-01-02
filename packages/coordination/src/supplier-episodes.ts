import { isDeepStrictEqual } from 'node:util';
import type { JournalEvent } from './journal-types.js';

interface Observation {
  feedback?: { kind: string; requester?: string };
  nativeStarted?: { orderedActivity?: boolean; milestone?: string };
}
interface Handoff {
  feedback: NonNullable<Observation['feedback']>;
  observations: string[];
}

/** Identical replays before the requester's next turn share one wait, even across worker runs. */
export function supplierEpisodes(timeline: readonly JournalEvent[]) {
  const pending = new Map<string, Handoff[]>();
  const requests = new Map<string, string[]>();
  for (const { observation, sequence, taskID } of timeline) {
    const { nativeStarted, feedback } = (observation ?? {}) as Observation;
    if (nativeStarted?.orderedActivity && nativeStarted.milestone)
      pending.delete(JSON.stringify([taskID, nativeStarted.milestone]));
    if (feedback?.kind !== 'supplier' || !feedback.requester) continue;
    const key = JSON.stringify([taskID, feedback.requester]);
    const active = pending.get(key) ?? [];
    const replay = active.find((item) => isDeepStrictEqual(item.feedback, feedback));
    if (replay) replay.observations.push(sequence);
    else {
      const observations = [sequence];
      requests.set(sequence, observations);
      active.push({ feedback, observations });
      pending.set(key, active);
    }
  }
  return requests;
}
