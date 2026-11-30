import { basename } from 'node:path';
import { textDigest } from '../../foundation/src/index.js';
import type { ArchitectureProposalDetail } from '../../architecture/src/review.js';
import type { Plan } from '../../direction/src/index.js';
import type { Verdict } from '../../verification/src/index.js';

export type ResultFields = Record<string, unknown>;

/** Summarize the retained proposal without repeating complete file contents. */
export function architectureResult(proposal: ArchitectureProposalDetail): ResultFields {
  return {
    summary: proposal.purpose,
    ...(proposal.files.length && { proposedFiles: proposal.files.map(({ path }) => path) }),
    ...(proposal.consequences.length && { consequences: proposal.consequences }),
    ...(proposal.implementation.length && { prerequisites: proposal.implementation }),
    ...(proposal.assignments?.length && {
      assignments: proposal.assignments.map(
        ({ owner, purpose, protectedPaths, implementationPaths }) => ({
          steward: owner,
          purpose,
          files: [...protectedPaths, ...implementationPaths],
        }),
      ),
    }),
  };
}

/** Present accepted milestones in their execution order with the human-facing criteria. */
export function directorResult(plan: Plan): ResultFields {
  return {
    summary: plan.focus.purpose,
    objectives: plan.focus.objectives,
    constraints: plan.focus.constraints,
    milestones: plan.milestones.map(({ id, owner, criteria, steps }) => ({
      title: id.replace(/[-_]+/g, ' '),
      steward: owner,
      criteria: criteria.map(({ description }) => description),
      activities: steps.filter(({ inapplicable }) => !inapplicable).map(({ activity }) => activity),
    })),
  };
}

/** Use the recorded verdict and resolve its criteria against the plan the reviewer saw. */
export function reviewerResult(verdict: Verdict, plan?: Plan): ResultFields | undefined {
  if (verdict.kind === 'blocked') return;
  const criteria = new Map(
    plan?.milestones.flatMap(({ owner, criteria }) =>
      criteria.map(
        ({ id, description }) => [id, { steward: owner, criterion: description }] as const,
      ),
    ),
  );
  if (verdict.kind === 'accepted') {
    return {
      summary: 'Independent review accepted the candidate.',
      criteria: verdict.criteria.map((id) => criteria.get(id) ?? { criterion: id }),
      evidence: verdict.evidence.map(evidenceReference),
    };
  }
  return {
    summary: 'Independent review returned the candidate for changes.',
    findings: verdict.findings.map(({ criterion, owner, reason, evidence }) => ({
      ...(criteria.get(criterion) ?? { steward: owner, criterion }),
      reason,
      evidence: evidence.map(evidenceReference),
    })),
  };
}

/** Identify evidence without exposing its physical Host location. */
export function evidenceReference(source: string) {
  return { path: basename(source), key: 'evidence:' + textDigest(source) };
}
