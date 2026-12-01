import type { Capture } from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import type { CandidateCheckFailure } from '../../verification/src/index.js';
import { activityCheckpoint, localRepairIndex } from './activity-repair.js';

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
export function checkCorrectionFindings(plan: Plan, failure: CandidateCheckFailure) {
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
function checkOwners(failure: CandidateCheckFailure) {
  return new Set(failure.checks.map(({ selection }) => selection?.owner));
}

/** Require proof of exactly one owner before looking for an unambiguous local repair. */
function singleCheckOwner(failure: CandidateCheckFailure) {
  const owners = checkOwners(failure);
  if (owners.size === 1) return [...owners][0];
}
