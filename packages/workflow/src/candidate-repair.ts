import type { PlanningContext } from './assembly.js';
import type { Capture } from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import { activityVerificationIDs } from '../../execution/src/index.js';
import type { CandidateCheckFailure } from '../../verification/src/index.js';
import { activityCheckpoint, localRepairIndex } from './activity-repair.js';
import {
  stopped,
  type Interrupted,
  type TaskEvent,
  type TaskSession,
  type WorkflowServices,
} from './services.js';

type CheckRepairEvidence = Pick<CandidateCheckFailure, 'reason' | 'evidence' | 'identity'> & {
  checks: readonly Pick<CandidateCheckFailure['checks'][number], 'selection'>[];
};

/** Reopen only the first applicable activity implicated by trusted check scope. */
export function candidateRepair(capture: Capture, plan: Plan, failure: CandidateCheckFailure) {
  const owner = singleCheckOwner(failure);
  if (!owner) return;
  let match;
  for (const [target, milestone] of plan.milestones.entries()) {
    if (milestone.owner !== owner) continue;
    const from = milestone.steps.length - 1;
    const step = milestone.steps.find(
      ({ activity }) =>
        localRepairIndex(capture, milestone, from, activity) !== undefined &&
        failure.checks.some(({ id }) =>
          activityVerificationIDs(capture, { owner, activity }).includes(id),
        ),
    );
    if (!step) continue;
    if (match) return;
    const { reason, evidence, identity } = failure;
    const activation = activityCheckpoint(milestone, from, step.activity, {
      kind: 'repair',
      activity: step.activity,
      reason,
      evidence,
      input: identity,
    });
    match = { target, activation };
  }
  return match;
}

/** Bind a failed candidate gate to the original scope when Direction must sequence the repair. */
function checkCorrectionFindings(plan: Plan, failure: CheckRepairEvidence) {
  const owners = checkOwners(failure);
  const milestones = plan.milestones.filter(({ owner }) => owners.has(owner));
  const affected = owners.has(undefined) || !milestones.length ? plan.milestones : milestones;
  const findings = affected.flatMap(({ owner, criteria }) =>
    criteria.map(({ id }) => ({
      owner,
      criterion: id,
      reason: failure.reason,
      evidence: failure.evidence,
    })),
  );
  return [...new Map(findings.map((finding) => [finding.criterion, finding])).values()];
}

/** Treat absent scope as an unresolved owner, even alongside a scoped failure. */
function checkOwners(failure: CheckRepairEvidence) {
  return new Set(failure.checks.map(({ selection }) => selection?.owner));
}

/** Require proof of exactly one owner before looking for an unambiguous local repair. */
function singleCheckOwner(failure: CandidateCheckFailure) {
  const owners = checkOwners(failure);
  if (owners.size === 1) return [...owners][0];
}

/** Give Direction the original accepted scope and exact result for a non-local failure. */
export function directionCheckRepair(plan: Plan, failure: CheckRepairEvidence) {
  return {
    ...failure,
    message: failure.reason,
    findings: checkCorrectionFindings(plan, failure),
  };
}

/** Avoid revisiting the same correction twice in one Host attempt. */
export class DirectionRepairVerification {
  private checkedThrough?: number;

  /** Use the task's admitted Host and cancellation signal for all correction checkpoints. */
  constructor(
    private readonly context: PlanningContext,
    private readonly isPlanning: () => boolean,
    private readonly repair: (
      activation: ReturnType<typeof activityCheckpoint>,
      target: number,
    ) => Interrupted | undefined,
  ) {}

  /** Let the Host validate cached inputs and log availability after each restart. */
  async verify(plan: Plan, completed?: number) {
    const {
      services: { execution },
      session,
      signal,
      input,
    } = this.context;
    if (
      this.isPlanning() ||
      (completed !== undefined && (input.guide || completed < plan.milestones.length))
    )
      return;
    const retained = retainedMilestones(session.history?.() ?? []);
    if (!retained || this.checkedThrough === retained.change) return;
    const interruption = await checkRetainedActivities(
      execution,
      session,
      plan,
      retained.milestones,
      signal,
    );
    if (interruption?.kind === 'retained-check-repair')
      return { outcome: this.repair(interruption.activation, interruption.target) };
    if (interruption) return { outcome: interruption };
    this.checkedThrough = retained.change;
    session.record({ retainedVerification: retained.identity });
    signal.throwIfAborted();
  }
}

/** Resolve affected completed checks before the correction enters candidate acceptance. */
async function checkRetainedActivities(
  execution: WorkflowServices['execution'],
  session: TaskSession,
  plan: Plan,
  milestones: ReadonlySet<string>,
  signal: AbortSignal,
) {
  for (const { target, milestone, index, activity } of retainedCheckSteps(
    session.capture,
    plan,
    milestones,
  )) {
    signal.throwIfAborted();
    if (!execution.recheckCompleted)
      return stopped('blocked', `Required recheck unavailable for ${milestone.owner}/${activity}`);
    const outcome = await execution.recheckCompleted(session, milestone, activity, signal);
    signal.throwIfAborted();
    if (!outcome) continue;
    const activation = activityCheckpoint(milestone, index, activity, outcome);
    return outcome.kind === 'blocked'
      ? stopped('blocked', outcome.reason, outcome.evidence)
      : { kind: 'retained-check-repair' as const, target, activation };
  }
}

/** Select only original, applicable activities with captured verification bindings. */
function* retainedCheckSteps(capture: Capture, plan: Plan, retained: ReadonlySet<string>) {
  const scopes = new Set<string>();
  for (const [target, milestone] of plan.milestones.entries()) {
    if (!retained.has(milestone.id)) continue;
    for (const [index, { activity, inapplicable }] of milestone.steps.entries()) {
      if (inapplicable || (activity === 'release' && milestone.intent === undefined)) continue;
      const scope = { owner: milestone.owner, activity };
      const key = JSON.stringify(scope);
      if (scopes.has(key) || !activityVerificationIDs(capture, scope).length) continue;
      scopes.add(key);
      yield { target, milestone, index, activity };
    }
  }
}

/** Recover the already-completed plan that a durable candidate correction extended. */
function retainedMilestones(events: readonly TaskEvent[]) {
  const index = events.findLastIndex((event) => 'plan' in event && event.candidateCheckRepair);
  if (index < 0) return;
  const correction = events[index];
  if (!correction || !('plan' in correction) || !correction.candidateCheckRepair) return;
  const identity = correction.candidateCheckRepair;
  const change = events.findLastIndex(
    (event) =>
      'plan' in event ||
      ('position' in event && event.repair) ||
      'checkpoint' in event ||
      'stagingPreparation' in event ||
      'architectureWrite' in event,
  );
  const prior = events.slice(0, index).findLast((event) => 'plan' in event)?.plan;
  if (prior) return { identity, change, milestones: new Set(prior.milestones.map(({ id }) => id)) };
}
