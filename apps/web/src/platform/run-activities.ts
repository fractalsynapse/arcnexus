import type { RunRole, RunState } from '../../../../packages/ui/src/index.js';
import type { ActivityAttribution, TimelineEntry } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';
import {
  actorRole,
  observation,
  observationPosition,
  type ObservationPosition,
} from './run-observation.js';

export interface RunActivity extends ObservationPosition {
  role: RunRole;
  actor?: ActivityAttribution;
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

/** Track independent activations and compact receipt identity for one recorded run. */
class RunActivities {
  readonly rows: RunActivity[] = [];
  private readonly byActivation = new Map<string, RunActivity>();
  private readonly latest = new Map<string, RunActivity>();
  private readonly merged = new Set<string>();

  /** Update the matching activation and leave independent host/human activity at its recorded position. */
  apply(frame: TimelineFrame, entry?: TimelineEntry) {
    const position = observationPosition(frame);
    const record = observation(frame);
    if (record.nativeStarted) this.start(position, record.nativeStarted);
    const finished =
      record.nativeFinished && this.byActivation.get(record.nativeFinished.activation);
    if (finished && record.nativeFinished) {
      finished.state = record.nativeFinished.failure ? 'Failed' : 'Finished';
      finished.durationMs = record.nativeFinished.durationMs;
    }
    if (record.activation) this.checkpoint(position, record.activation);
    if (!entry || this.duplicateMerge(record.outcome)) return;
    const native = record.nativeEvent?.activation;
    const current = this.latest.get(position.scope);
    const target = native
      ? this.byActivation.get(native)
      : sameActivity(entry.actor, current?.actor)
        ? current
        : undefined;
    if (target && !entry.question) appendEntry(target.entries, entry);
    else
      this.rows.push({
        ...position,
        role: entry.question ? 'human' : actorRole(entry.actor),
        actor: entry.actor,
        entries: [entry],
      });
  }

  /** Identify independent attempts even when the same actor and activity run again. */
  private start(
    position: ObservationPosition,
    actor: NonNullable<ReturnType<typeof observation>['nativeStarted']>,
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
  }

  /** Model success alone does not establish completion of the steward activity. */
  private checkpoint(
    position: ObservationPosition,
    checkpoint: NonNullable<ReturnType<typeof observation>['activation']>,
  ) {
    const current = this.latest.get(position.scope);
    const { owner, step, milestone, outcome } = checkpoint;
    if (!owner || !step || !milestone || !outcome) return;
    const actor = { component: owner, activity: step };
    const state = checkpointState(outcome.kind);
    if (!state) return;
    if (current && sameActivity(current.actor, actor)) Object.assign(current, { milestone, state });
    else
      this.rows.push({
        ...position,
        role: 'host',
        actor,
        milestone,
        state,
        entries: [],
      });
  }

  /** Collapse identical structured staging receipts in the overview only. */
  private duplicateMerge(outcome: ReturnType<typeof observation>['outcome']) {
    if (outcome?.kind !== 'merged' || !outcome.commit) return false;
    const pull = outcome.evidence?.find((item) =>
      /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(item),
    );
    const key = JSON.stringify([outcome.commit, pull ?? null]);
    if (this.merged.has(key)) return true;
    this.merged.add(key);
    return false;
  }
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
