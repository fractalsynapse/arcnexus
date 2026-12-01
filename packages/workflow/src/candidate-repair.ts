import type { Capture } from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import type { CandidateCheckFailure } from '../../verification/src/index.js';
import { localRepairIndex } from './activity-repair.js';
import type { ActivityCheckpoint } from './services.js';

/** Reopen only the first applicable activity implicated by trusted check scope. */
export function candidateRepair(capture: Capture, plan: Plan, failure: CandidateCheckFailure) {
  const owners = checkOwners(failure);
  const [owner] = owners;
  if (!owner || owners.size !== 1) return;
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
    const activation: ActivityCheckpoint = {
      milestone: milestone.id,
      owner,
      index: from,
      step: step.activity,
      outcome: {
        kind: 'repair',
        activity: step.activity,
        ...repairEvidence(failure),
      },
    };
    return { target, activation };
  }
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

/** Carry the exact check report into the existing local repair checkpoint. */
function repairEvidence({ reason, evidence, identity }: CandidateCheckFailure) {
  return { reason, evidence, input: identity };
}

/** Treat absent scope as an unresolved owner, even alongside a scoped failure. */
function checkOwners(failure: CandidateCheckFailure) {
  return new Set(failure.checks.map(({ selection }) => selection?.owner));
}
