import type { RunRole, RunState } from '../../../../packages/ui/src/index.js';
import type { ActivityAttribution, TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';
import {
  actorRole,
  observation,
  observationPosition,
  type ObservationPosition,
  type RunObservation,
} from './run-observation.js';

export interface RunActivity extends ObservationPosition {
  role: RunRole;
  actor?: ActivityAttribution;
  parentActivity?: string;
  milestone?: string;
  state?: RunState;
  durationMs?: number;
  attempt?: number;
  entries: TimelineEntry[];
}

/** Associate observations with the recorded activation rather than the nearest visible message. */
export function runActivities(
  frames: readonly TimelineFrame[],
  entries: ReadonlyMap<string, TimelineEntry>,
) {
  const activities = new RunActivities();
  for (const frame of frames) activities.apply(frame, entries.get(frame.sequence));
  numberAttempts(activities.rows);
  return activities.rows;
}

/** Summarize the visible milestone's workflow progress. */
export function milestoneState(rows: readonly RunActivity[]) {
  return rows.some(({ state }) => state === 'Running') ? 'Running' : rows.at(-1)?.state;
}

function numberAttempts(rows: RunActivity[]) {
  const attempts = new Map<string, number>();
  for (const row of rows) {
    if (!row.actor || !row.state) continue;
    const { component, activity } = row.actor;
    const key = JSON.stringify([row.taskID ?? row.scope, row.milestone, component, activity]);
    row.attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, row.attempt);
  }
}

/** Track independent activations for one recorded run. */
class RunActivities {
  readonly rows: RunActivity[] = [];
  private readonly byActivation = new Map<string, RunActivity>();
  private readonly latest = new Map<string, RunActivity>();
  private readonly checkpointed = new Set<string>();
  private readonly pending = new Map<string, RunActivity>();
  private readonly plans = new Map<string, NonNullable<RunObservation['plan']>>();

  /** Update the matching activation and leave independent host/human activity at its recorded position. */
  apply(frame: TimelineFrame, entry?: TimelineEntry) {
    const position = observationPosition(frame);
    const record = observation(frame);
    this.observeActivity(position, record);
    if (!entry) return;
    const native = record.nativeEvent?.activation;
    const current = this.latest.get(position.scope);
    const target = native
      ? this.byActivation.get(native)
      : sameActivity(entry.actor, current?.actor) || (entry.question && !entry.actor)
        ? current
        : undefined;
    if (target && !entry.question) appendEntry(target.entries, entry);
    else
      this.rows.push({
        ...position,
        role: entry.question ? 'human' : actorRole(entry.actor),
        actor: entry.actor,
        parentActivity: entry.question ? target?.id : undefined,
        entries: [entry],
      });
  }

  /** Observe native measurements and authoritative Workflow transitions. */
  private observeActivity(position: ObservationPosition, record: RunObservation) {
    const { plan, nativeStarted, nativeFinished, activation } = record;
    if (plan) this.plans.set(position.taskID ?? position.scope, plan);
    if (nativeStarted) this.start(position, nativeStarted);
    if (nativeFinished) this.finish(nativeFinished);
    if (activation) this.checkpoint(position, activation);
  }

  /** A native result cannot complete an ordered activity before its Host checks. */
  private finish(result: NonNullable<RunObservation['nativeFinished']>) {
    const row = this.byActivation.get(result.activation);
    if (!row) return;
    row.durationMs = result.durationMs;
    if (this.checkpointed.has(row.id)) return;
    if (result.failure) row.state = 'Failed';
    else if (
      row.actor &&
      this.pending.get(activityKey(row.scope, row.actor, row.milestone)) !== row
    )
      row.state = 'Finished';
  }

  /** Identify independent attempts even when the same actor and activity run again. */
  private start(
    position: ObservationPosition,
    actor: NonNullable<RunObservation['nativeStarted']>,
  ) {
    const row: RunActivity = {
      ...position,
      role: actorRole(actor),
      actor,
      milestone: actor.milestone ?? actor.assignment,
      entries: [],
      state: 'Running',
    };
    this.rows.push(row);
    this.byActivation.set(actor.activation, row);
    this.latest.set(position.scope, row);
    if (row.role === 'steward' && this.ordered(position, actor)) this.awaitCheckpoint(row, actor);
  }

  /** Match historical milestone steps when the native journal predates explicit ordering. */
  private ordered(
    position: ObservationPosition,
    actor: NonNullable<RunObservation['nativeStarted']>,
  ) {
    if (!actor.milestone || actor.assignment) return false;
    if (actor.orderedActivity !== undefined) return actor.orderedActivity;
    const plan = this.plans.get(position.taskID ?? position.scope);
    return plan?.milestones.some(
      ({ id, owner, steps }) =>
        id === actor.milestone &&
        owner === actor.component &&
        steps?.some(({ activity, inapplicable }) => activity === actor.activity && !inapplicable),
    );
  }

  /** Only the latest invocation of this exact activity awaits acceptance. */
  private awaitCheckpoint(row: RunActivity, actor: ActivityAttribution) {
    const key = activityKey(row.scope, actor, row.milestone);
    const prior = this.pending.get(key);
    if (prior?.state === 'Running') prior.state = 'Returned';
    this.pending.set(key, row);
  }

  /** Model success alone does not establish completion of the steward activity. */
  private checkpoint(
    position: ObservationPosition,
    checkpoint: NonNullable<RunObservation['activation']>,
  ) {
    const current = this.latest.get(position.scope);
    const { owner, step, milestone, outcome } = checkpoint;
    if (!owner || !step || !milestone || !outcome) return;
    const actor = { component: owner, activity: step };
    const state = checkpointState(outcome.kind);
    if (!state) return;
    const key = activityKey(position.scope, actor, milestone);
    const target =
      this.pending.get(key) ??
      (current?.milestone === milestone && sameActivity(current.actor, actor)
        ? current
        : undefined);
    if (target) {
      this.pending.delete(key);
      Object.assign(target, { milestone, state });
      this.checkpointed.add(target.id);
    } else
      this.rows.push({
        ...position,
        role: 'host',
        actor,
        milestone,
        state,
        entries: [],
      });
  }
}

function activityKey(
  scope: string,
  { component, activity }: ActivityAttribution,
  milestone?: string,
) {
  return JSON.stringify([scope, component, activity, milestone]);
}

function checkpointState(kind: string): RunState | undefined {
  if (kind === 'repair' || kind === 'supplier') return 'Returned';
  if (kind === 'blocked' || kind === 'question') return 'Waiting';
  if (kind === 'completed') return 'Passed';
}

function appendEntry(entries: TimelineEntry[], entry: TimelineEntry) {
  const previous = entries.at(-1);
  if (previous && !entry.message && entry.operations.length && !previous.question) {
    entries[entries.length - 1] = {
      ...previous,
      operations: [...previous.operations, ...entry.operations],
    };
  } else entries.push(entry);
}

function sameActivity(left?: ActivityAttribution, right?: ActivityAttribution) {
  return left && right && left.component === right.component && left.activity === right.activity;
}
