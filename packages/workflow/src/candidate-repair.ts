import type { Capture } from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import { activityVerificationIDs } from '../../execution/src/index.js';
import type { CandidateCheckFailure } from '../../verification/src/index.js';
import { activityCheckpoint, localRepairIndex } from './activity-repair.js';
import { stopped, type TaskEvent, type TaskSession, type WorkflowServices } from './services.js';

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
          capture.components[owner]?.activities[activity]?.verification?.includes(id),
        ),
    );
    if (!step || step.activity === 'review' || step.activity === 'release') continue;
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

/** Revalidate retained activities against the assembled tree after Direction completes its repair. */
export async function recheckDirectionRepair(
  { execution }: WorkflowServices,
  session: TaskSession,
  plan: Plan,
  signal: AbortSignal,
) {
  const retained = retainedMilestones(session.history?.() ?? []);
  if (!retained) return;
  let checked = false;
  for (const { target, milestone, index, activity } of retainedCheckSteps(
    session.capture,
    plan,
    retained,
  )) {
    signal.throwIfAborted();
    if (!execution.recheckCompleted)
      return stopped('blocked', `Required recheck unavailable for ${milestone.owner}/${activity}`);
    const outcome = await execution.recheckCompleted(session, milestone, activity, signal);
    signal.throwIfAborted();
    checked = true;
    if (!outcome) continue;
    const activation = activityCheckpoint(milestone, index, activity, outcome);
    return outcome.kind === 'blocked'
      ? stopped('blocked', outcome.reason, outcome.evidence)
      : { kind: 'retained-check-repair' as const, target, activation };
  }
  if (checked) return 'passed' as const;
}

/** Select only original, applicable activities with captured verification bindings. */
function* retainedCheckSteps(capture: Capture, plan: Plan, retained: ReadonlySet<string>) {
  for (const [target, milestone] of plan.milestones.entries()) {
    if (!retained.has(milestone.id)) continue;
    for (const [index, { activity, inapplicable }] of milestone.steps.entries()) {
      if (inapplicable || activity === 'release') continue;
      if (activityVerificationIDs(capture, { owner: milestone.owner, activity }).length)
        yield { target, milestone, index, activity };
    }
  }
}

/** Recover the already-completed plan that a durable candidate correction extended. */
function retainedMilestones(events: readonly TaskEvent[]) {
  const index = events.findLastIndex((event) => 'plan' in event && event.candidateCheckRepair);
  if (index < 0) return;
  const prior = events.slice(0, index).findLast((event) => 'plan' in event)?.plan;
  if (prior) return new Set(prior.milestones.map(({ id }) => id));
}
