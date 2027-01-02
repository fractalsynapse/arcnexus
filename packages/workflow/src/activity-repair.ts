import { isDeepStrictEqual } from 'node:util';
import { acceptedPosition } from './milestone-graph.js';
import type { Capture } from '../../architecture/src/index.js';
import { reviewKey } from './assembly.js';
import {
  supplierLinkDiagnostic,
  type Milestone,
  type Plan,
  type PlanActivity,
} from '../../direction/src/index.js';
import {
  stopped,
  selfLinkedSupplier,
  type ActivityCheckpoint,
  type ActivityOutcome,
  type ActivityRepair,
  type TaskEvent,
  type TaskSession,
  type WorkflowServices,
} from './services.js';

/** Resume the caller of an invalid retained supplier request without sending it to Direction. */
export function supplierRequestRepair(plan: Plan, activation: ActivityCheckpoint) {
  const diagnostic = supplierLinkDiagnostic(plan, {
    ...activation.outcome,
    requester: activation.milestone,
  });
  if (diagnostic)
    return {
      phase: 'activity' as const,
      message: diagnostic,
      evidence: activation.outcome.evidence,
    };
}

/** Validate a local rewind without changing accepted work, authority or the Director's sequence. */
export function activityRepair(
  capture: Capture,
  milestone: Milestone,
  activation: ActivityCheckpoint,
  events: readonly TaskEvent[],
) {
  const outcome = activation.outcome;
  if (outcome.kind !== 'repair') throw new Error('Expected a local activity repair');
  const index = localRepairIndex(capture, milestone, activation.index, outcome.activity);
  if (
    milestone.id !== activation.milestone ||
    milestone.owner !== activation.owner ||
    index === undefined
  )
    return stopped(
      'blocked',
      `Unavailable local repair: ${milestone.owner}/${outcome.activity}`,
      outcome.evidence,
    );
  const { activity, reason, input, evidence } = outcome;
  const repair: ActivityRepair = { milestone: milestone.id, activity, reason, input, evidence };
  return seenRepair(events, repair)
    ? stopped('blocked', outcome.reason, outcome.evidence)
    : { index, repair };
}

/** Resolve an applicable rewind target without permitting a forward jump or changing captured authority. */
export function localRepairIndex(
  capture: Capture,
  milestone: Milestone,
  from: number,
  activity: ActivityRepair['activity'],
) {
  const index = milestone.steps.findIndex((step) => step.activity === activity);
  const step = milestone.steps[index];
  const mapping = capture.components[milestone.owner]?.activities[activity];
  const legacyGate = milestone.intent === undefined && ['review', 'release'].includes(activity);
  if (
    !step ||
    legacyGate ||
    step.inapplicable ||
    index > from ||
    !mapping ||
    mapping.executor === 'host'
  )
    return;
  return index;
}

/** Expose exactly the editable activities the current caller may revisit under captured authority. */
export function localRepairTargets(capture: Capture, milestone: Milestone, from: number) {
  return milestone.steps
    .filter(({ activity }) => localRepairIndex(capture, milestone, from, activity) !== undefined)
    .map(({ activity }) => activity);
}

/** Replay completed valid transitions; unavailable responses resume their caller at the retained cursor. */
export function replayableActivity(
  capture: Capture,
  milestone: Milestone | undefined,
  activation: ActivityCheckpoint,
) {
  return (
    (activation.outcome.kind !== 'blocked' || Boolean(activation.outcome.holdContext)) &&
    !selfLinkedSupplier(activation.outcome, activation.milestone) &&
    !invalidRetainedRepair(capture, milestone, activation)
  );
}

/** Retry a legacy malformed response at its original cursor rather than replay its invalid transition. */
function invalidRetainedRepair(
  capture: Capture,
  milestone: Milestone | undefined,
  activation: ActivityCheckpoint,
) {
  if (!milestone || activation.outcome.kind !== 'repair') return false;
  const step = milestone.steps[activation.index];
  return (
    milestone.id === activation.milestone &&
    milestone.owner === activation.owner &&
    step?.activity === activation.step &&
    !step.inapplicable &&
    Boolean(capture.components[milestone.owner]?.activities[activation.step]) &&
    localRepairIndex(capture, milestone, activation.index, activation.outcome.activity) ===
      undefined
  );
}

/** Stop revisiting a finding when the host's recorded component inputs have not changed. */
function seenRepair(events: readonly TaskEvent[], repair: ActivityRepair) {
  return events.some(
    (event) =>
      'position' in event &&
      event.repair &&
      event.repair.milestone === repair.milestone &&
      event.repair.activity === repair.activity &&
      event.repair.reason === repair.reason &&
      event.repair.input === repair.input,
  );
}

/** Save the exact milestone and activity cursor together with any repair finding. */
export function recordPosition(
  session: TaskSession,
  completed: number,
  activities: ReadonlyMap<string, number>,
  {
    done,
    ...changes
  }: Omit<Extract<TaskEvent, { position: unknown }>, 'position'> & {
    done?: ReadonlySet<string>;
  } = {},
) {
  const plan = session.history?.().findLast((event) => 'plan' in event)?.plan;
  const accepted = plan?.milestones
    .filter((node, index) => (done ? done.has(node.id) : index < completed))
    .map((node) => node.id);
  session.record({
    position: {
      completed,
      ...(accepted && { accepted }),
      activities: Object.fromEntries(activities),
    },
    ...changes,
  });
}

/** A Host acknowledgement consumes one occurrence, even if the next turn stops at the same cursor. */
function resolvedRequests(events: readonly TaskEvent[]) {
  const resolved = new Set<TaskEvent>();
  let ordinal = 0;
  let request: Extract<TaskEvent, { activation: ActivityCheckpoint }> | undefined;
  for (const event of events) {
    if ('activation' in event) {
      ordinal++;
      request = event;
    }
    if (!request) continue;
    const proof = acknowledgement(event, request.activation);
    if (
      proof &&
      ordinal === proof.ordinal &&
      isDeepStrictEqual(proof.activation, request.activation)
    )
      resolved.add(request);
  }
  return resolved;
}

function acknowledgement(event: TaskEvent, activation: ActivityCheckpoint) {
  if (activation.outcome.kind === 'supplier' && 'capabilityResolution' in event)
    return event.capabilityResolution;
  if (activation.outcome.kind !== 'escalation') return;
  if ('recoveredAnswer' in event) return event.recoveredAnswer;
  if (!('milestoneTiming' in event)) return;
  const clock = event.milestoneTiming;
  if (clock.phase === 'trial' && clock.evidence && clock.node === activation.milestone)
    return clock.probe?.log ? clock.probe : clock.answer;
}

/** A position acknowledges the activities it actually advanced, never an unrelated sibling. */
function pendingEvents(events: readonly TaskEvent[], committed: number) {
  const plan = events.findLastIndex((entry) => 'plan' in entry);
  const retained = new Map<string, TaskEvent>();
  for (const event of events.slice(plan + 1, committed + 1)) {
    if ('activation' in event) retained.set(event.activation.milestone, event);
    if (!('position' in event)) continue;
    for (const [id, record] of retained) {
      if (!('activation' in record)) continue;
      if (
        (event.verificationReview && record.activation.outcome.kind === 'supplier') ||
        event.position.accepted?.includes(id) ||
        event.repair?.milestone === id ||
        (event.position.activities[id] ?? 0) > record.activation.index
      )
        retained.delete(id);
    }
  }
  const tail = events
    .slice(Math.max(plan, committed) + 1)
    .filter((entry) => !handledCandidateFailure(events, entry));
  const resolved = resolvedRequests(events);
  return [...retained.values(), ...tail].filter((entry) => !resolved.has(entry));
}

function reopenReview(pending: TaskEvent[], rejected: Set<string>, reviewTree: string) {
  const last = pending.findLast((e) => 'verdict' in e);
  if (last?.verdict.kind !== 'rejected' || last.candidate.digest !== reviewTree)
    throw Error('Matching rejected guide is unavailable for re-review');
  rejected.delete(reviewKey(last.candidate));
  pending.splice(pending.indexOf(last), 1);
}

/** Recover the committed cursor and only the outcomes that can still change it. */
export function restorePosition(
  events: readonly TaskEvent[],
  activities: Map<string, number>,
  rejected: Set<string>,
  reviewTree?: string,
) {
  for (const event of events)
    if ('verdict' in event && event.verdict.kind === 'rejected')
      rejected.add(reviewKey(event.candidate));
  const committed = events.findLastIndex((event) => 'position' in event);
  const event = events[committed];
  const position = event && 'position' in event ? event.position : undefined;
  for (const [id, index] of Object.entries(position?.activities ?? {})) activities.set(id, index);
  const pending = pendingEvents(events, committed);
  if (reviewTree) reopenReview(pending, rejected, reviewTree);
  return {
    completed: position?.completed ?? 0,
    accepted: acceptedPosition(
      events.slice(0, committed + 1),
      position?.completed ?? 0,
      position?.accepted,
    ),
    pending,
  };
}

/** Resume with a fresh check when the retained failure already led to a durable correction. */
function handledCandidateFailure(events: readonly TaskEvent[], entry: TaskEvent) {
  if (!('candidateCheckFailure' in entry)) return false;
  const { identity } = entry.candidateCheckFailure;
  return events.some(
    (event) =>
      ('plan' in event && event.candidateCheckRepair === identity) ||
      ('position' in event && event.repair?.input === identity),
  );
}

/** A candidate-induced rewind revalidates retained checks on every subsequent milestone it crosses. */
function revalidateRetainedChecks(events: readonly TaskEvent[], milestone: number) {
  const failures = new Set(
    events.flatMap((event) =>
      'candidateCheckFailure' in event ? [event.candidateCheckFailure.identity] : [],
    ),
  );
  return events.some(
    (event) =>
      'position' in event &&
      event.position.completed < milestone &&
      (event.repair?.revalidateDownstream ||
        (event.repair?.input !== undefined && failures.has(event.repair.input))),
  );
}

/** Keep the retained operation result bound to the exact ordered milestone activity. */
export function activityCheckpoint(
  milestone: Milestone,
  index: number,
  step: PlanActivity,
  outcome: ActivityOutcome,
): ActivityCheckpoint {
  return { milestone: milestone.id, owner: milestone.owner, index, step, outcome };
}

/** Preserve a completed activity only after the Host checks any newly affected inputs. */
export function retainedActivityCheck(
  { execution }: WorkflowServices,
  session: TaskSession,
  milestone: number,
  start: number,
) {
  if (start > 0 && revalidateRetainedChecks(session.history?.() ?? [], milestone))
    return execution.recheckCompleted?.bind(execution, session);
}
