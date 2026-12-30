import { isDeepStrictEqual } from 'node:util';
import type { HostTask } from '../../execution/src/index.js';
import type { Plan, Rejection } from '../../direction/src/index.js';

export interface VerificationIdentity {
  tree: string;
  base: string;
  capture: string;
  acceptance: string;
  inputs: string;
}

export interface Candidate {
  verification?: VerificationIdentity;
  digest: string;
  unchanged?: boolean;
  ownerEvidenceDigest?: string;
  evidence: readonly string[];
}

export type Verdict =
  | {
      kind: 'accepted';
      feedback?: string;
      commitMessage?: { subject: string; body: string };
      candidate: string;
      verification?: VerificationIdentity;
      criteria: readonly string[];
      research?: readonly string[];
      evidence: readonly string[];
    }
  | {
      kind: 'rejected';
      feedback?: string;
      candidate: string;
      verification?: VerificationIdentity;
      findings: readonly Rejection[];
      research?: readonly string[];
    }
  | {
      kind: 'blocked';
      reason: string;
      evidence: readonly string[];
      providerFailure?: 'test-stack';
    };

export interface CandidateCheckFailure {
  findings?: readonly Rejection[];
  kind: 'check-failed';
  reason: string;
  evidence: readonly string[];
  identity: string;
  checks: readonly Awaited<ReturnType<HostTask['check']>>[];
}

export type VerificationResult = Verdict | CandidateCheckFailure;

/** Check independently established obligations exactly once, regardless of reporting order. */
export function validateCoverage(required: readonly string[], observed: readonly string[]) {
  const remaining = new Set(required);
  if (
    remaining.size !== required.length ||
    observed.some((id) => !id.trim() || !remaining.delete(id)) ||
    remaining.size
  )
    throw new Error('Reviewer verdict does not cover the complete acceptance');
}

/** Reject a verdict that does not bind to the assembled candidate and its acceptance. */
export function validateVerdict(plan: Plan, candidate: Candidate, verdict: Verdict) {
  if (verdict.kind === 'blocked') return;
  validateCandidate(candidate, verdict);
  const criteria = new Map(
    plan.milestones.flatMap(({ owner, criteria }) =>
      criteria.map(({ id }) => [id, owner] as const),
    ),
  );
  if (verdict.kind === 'accepted') {
    validateCoverage([...criteria.keys()], verdict.criteria);
    return;
  }
  if (
    !verdict.findings.length ||
    verdict.findings.some(
      (finding) =>
        criteria.get(finding.criterion) !== finding.owner ||
        !finding.evidence.length ||
        !finding.reason.trim(),
    )
  )
    throw new Error('Reviewer rejection must name known criteria, owners and evidence');
}

export {
  confirmedRegression,
  reconciledRegression,
  reviewPredictions,
  reviewRegression,
  type PredictionReview,
} from './assertion-review.js';
export { verify, verificationChecks } from './native.js';

export { verdictResponseSchema } from './verdict-schema.js';

export {
  verifyActivityCommands,
  verifyStage,
  verificationIdentity,
  applicableCommand,
  confirmedContribution,
  latestCommand,
} from './identity.js';

/** Reject stale review identities without depending on JSON object member order. */
function validateCandidate(candidate: Candidate, verdict: Exclude<Verdict, { kind: 'blocked' }>) {
  if (candidate.digest !== verdict.candidate)
    throw new Error('Reviewer verdict refers to a different candidate');
  if (candidate.verification && !isDeepStrictEqual(candidate.verification, verdict.verification))
    throw new Error('Reviewer verdict refers to a different verification identity');
}
