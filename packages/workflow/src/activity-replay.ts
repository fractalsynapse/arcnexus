import type { Milestone, Rejection } from '../../direction/src/index.js';
import type { Candidate, CandidateCheckFailure } from '../../verification/src/index.js';
import { replayableActivity } from './activity-repair.js';
import { supersededReviewedHold } from './reviewed-hold.js';
import type { ActivityCheckpoint, TaskEvent, TaskOutcome, TaskSession } from './services.js';

interface Replay {
  milestone(): Milestone | undefined;
  correct(candidate: Candidate, findings: readonly Rejection[]): Promise<TaskOutcome | undefined>;
  repair(
    failure: CandidateCheckFailure,
  ): TaskOutcome | undefined | Promise<TaskOutcome | undefined>;
  activity(checkpoint: ActivityCheckpoint): Promise<TaskOutcome | undefined>;
}

/** Replay retained findings at the current position before starting a new activation. */
export async function replayOutcomes(
  session: TaskSession,
  events: readonly TaskEvent[],
  signal: AbortSignal,
  replay: Replay,
) {
  for (const event of events) {
    if ('verdict' in event && event.verdict.kind === 'rejected')
      return replay.correct(event.candidate, event.verdict.findings);
    if ('candidateCheckFailure' in event) return replay.repair(event.candidateCheckFailure);
    if (!('activation' in event)) continue;
    if (!replayableActivity(session.capture, replay.milestone(), event.activation)) continue;
    if (await supersededReviewedHold(session, event.activation, signal)) continue;
    const interrupted = await replay.activity(event.activation);
    if (interrupted) return interrupted;
  }
}
