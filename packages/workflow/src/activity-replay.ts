import { prepareVerification, type Cursor } from './adopted-activity-plan.js';
import type { PlanningContext } from './assembly.js';

import type { Rejection } from '../../direction/src/index.js';
import type { Candidate, CandidateCheckFailure } from '../../verification/src/index.js';
import { replayableActivity } from './activity-repair.js';
import { supersededReviewedHold } from './reviewed-hold.js';
import type { ActivityCheckpoint, TaskEvent, TaskOutcome } from './services.js';

interface Replay {
  cursor(): Cursor;
  correct(candidate: Candidate, findings: readonly Rejection[]): Promise<TaskOutcome | undefined>;
  repair(
    failure: CandidateCheckFailure,
  ): TaskOutcome | undefined | Promise<TaskOutcome | undefined>;
  activity(checkpoint: ActivityCheckpoint): Promise<TaskOutcome | undefined>;
}

/** Replay retained findings at the current position before starting a new activation. */
export async function replayOutcomes(
  context: PlanningContext,
  events: readonly TaskEvent[],
  replay: Replay,
) {
  for (const event of events) {
    if ('verdict' in event && event.verdict.kind === 'rejected')
      return replay.correct(event.candidate, event.verdict.findings);
    if ('candidateCheckFailure' in event) return replay.repair(event.candidateCheckFailure);
    if (!('activation' in event)) continue;
    const cursor = replay.cursor();
    const caller = cursor.plan.milestones.find((node) => node.id === event.activation.milestone);
    if (!caller || cursor.done?.has(caller.id)) continue;
    if (!replayableActivity(context.session.capture, caller, event.activation)) continue;
    if (await supersededReviewedHold(context.session, event.activation, context.signal)) continue;
    const interrupted = await resumeActivity(
      context,
      { ...cursor, node: caller },
      event.activation,
      replay.activity,
    );
    if (interrupted) return interrupted;
  }
}

/** Reopen a linked verification request at its actual cursor, retaining unrelated supplier work. */
async function resumeActivity(
  context: PlanningContext,
  cursor: Cursor,
  checkpoint: ActivityCheckpoint,
  apply: Replay['activity'],
) {
  const { milestone, owner, outcome, index, step } = checkpoint;
  const { plan, positions, completed } = cursor;
  const caller = cursor.node ?? plan.milestones[completed];
  if (
    outcome.kind === 'supplier' &&
    outcome.milestone &&
    caller?.id === milestone &&
    caller.owner === owner &&
    caller.steps[index]?.activity === step &&
    positions.get(milestone) === index &&
    plan.milestones.some((m) => m.id === outcome.milestone && m.owner === outcome.owner) &&
    ((await context.session.resolveCapability?.(checkpoint, context.signal)) ||
      (await prepareVerification(context, cursor, outcome.milestone)))
  )
    return;
  return apply(checkpoint);
}
