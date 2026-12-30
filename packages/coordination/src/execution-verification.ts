import { z } from 'zod';
import { checkMatches } from '../../foundation/src/index.js';
import type { HostTask } from '../../execution/src/index.js';
import {
  objectiveChangeMessages,
  readObjectiveDecision,
} from '../../planner/src/objective-review.js';
import type { ArchitectureReviewDecision } from '../../architecture/src/review.js';
import {
  candidateEdited,
  executionObservations,
  type CandidateEdits,
  type ExecutionPhase,
} from './execution-resources.js';
import type { JournalEvent } from './journal-types.js';
import type { WorkflowReview } from './workflow-review.js';

const step = z.object({
  state: z.enum(['pending', 'active', 'passed', 'failed']),
  detail: z.string(),
});
export const verificationProgress = z.partialRecord(
  z.enum(['approval', 'ownership', 'checks', 'review', 'staging']),
  step,
);
export type VerificationProgress = z.output<typeof verificationProgress>;
type Step = z.output<typeof step>;
type Check = Awaited<ReturnType<HostTask['check']>>;
type Gate = { review?: WorkflowReview; answer?: string };
type Observation = CandidateEdits & {
  architectureProposal?: { proposal?: { id: string; baseline: string } };
  architectureDecision?: ArchitectureReviewDecision;
  clarification?: Gate;
  objectiveChangeReview?: { state?: 'waiting' | 'approved' | 'declined' };
  message?: string;
  evidence?: readonly string[];
  recommendationAssessment?: { selected?: readonly unknown[] };
  operation?: { name?: string; phase?: string };
  check?: Check;
  phase?: string;
  verification?: { checks?: readonly Check[] };
  nativeStarted?: { component?: string; activity?: string; role?: string };
  verdict?: { kind?: string };
  publication?: unknown;
  publicationVerificationPending?: unknown;
  publicationVerification?: unknown;
  publicationCheckFailure?: unknown;
  publicationHold?: unknown;
};
type Selection = { execution: string; phase: ExecutionPhase; active: boolean; outcome: unknown };

/** Summarize durable verification steps for the selected attempt without replaying the full feed in the UI. */
export function executionVerification(events: readonly JournalEvent[], selection: Selection) {
  const { execution, phase, active, outcome } = selection;
  const kind =
    outcome && typeof outcome === 'object' && 'kind' in outcome ? outcome.kind : undefined;
  const progress: VerificationProgress = {};
  let proposal: NonNullable<Observation['architectureProposal']>['proposal'];
  for (const { root, record } of executionObservations<Observation>(events, execution, phase)) {
    if (root) {
      proposal = record.architectureProposal?.proposal ?? proposal;
      const decision = approval(record, phase, proposal);
      if (decision) progress.approval = decision;
    }
    updateVerification(progress, record);
  }
  if (kind === 'merged')
    progress.staging = { state: 'passed', detail: 'Verified on the staging branch' };
  if (!active) quietUnfinished(progress, kind === 'blocked');
  return progress;
}

function approval(
  record: Observation,
  phase: ExecutionPhase,
  proposal?: NonNullable<Observation['architectureProposal']>['proposal'],
): Step | undefined {
  const gate = record.clarification;
  if (phase === 'plan')
    return objectiveChange(record) ?? objectiveApproval(gate, record.recommendationAssessment);
  const choice = record.architectureDecision;
  if (choice && choice.id === proposal?.id && choice.baseline === proposal.baseline)
    return approvalDecision(choice.action);
  if (
    record.architectureProposal ||
    (gate?.review && 'kind' in gate.review && gate.answer === undefined)
  )
    return { state: 'active', detail: 'Awaiting approval' };
}

/** Read the host's exact single-objective receipt, including retained logs predating the typed marker. */
function objectiveChange({
  objectiveChangeReview,
  phase,
  message,
  evidence,
}: Observation): Step | undefined {
  const state = objectiveChangeReview?.state;
  if (state === 'waiting') return { state: 'active', detail: 'Awaiting approval' };
  if (state === 'approved') return approvalDecision('approve');
  if (state === 'declined') return approvalDecision('decline');
  if (phase === 'planning' && evidence?.some((item) => item.endsWith('objective-decision.md'))) {
    if (message === objectiveChangeMessages.approved) return approvalDecision('approve');
    if (message === objectiveChangeMessages.declined) return approvalDecision('decline');
  }
}

function objectiveApproval(
  gate?: Gate,
  assessment?: Observation['recommendationAssessment'],
): Step | undefined {
  if (assessment?.selected?.length) return approvalDecision('approve');
  const review = gate?.review;
  if (!review || 'kind' in review) return;
  if (gate.answer === undefined) return { state: 'active', detail: 'Awaiting approval' };
  try {
    return approvalDecision(readObjectiveDecision(gate.answer, review).action);
  } catch {}
}

function approvalDecision(action: string): Step {
  if (action === 'approve') return { state: 'passed', detail: 'Approved' };
  if (action === 'revise') return { state: 'failed', detail: 'Changes requested' };
  return { state: 'failed', detail: 'Declined' };
}

function ownership({ check, operation }: Observation): Step | undefined {
  if (check?.id === 'architecture-ownership') return checked(checkMatches(check));
  if (operation?.name === 'architecture-ownership' && operation.phase === 'started')
    return { state: 'active', detail: 'Running' };
}

function checked(ok: boolean): Step {
  return ok ? { state: 'passed', detail: 'Passed' } : { state: 'failed', detail: 'Failed' };
}

function updateVerification(progress: VerificationProgress, record: Observation) {
  if (candidateEdited(record)) {
    delete progress.ownership;
    delete progress.checks;
    clearFinalEvidence(progress);
  }
  if (record.verification) clearFinalEvidence(progress);
  const { checks } = record.verification ?? {};
  if (checks?.length) progress.checks = checked(checks.every((check) => checkMatches(check)));
  else if (record.phase === 'verification' && !progress.checks)
    progress.checks = { state: 'active', detail: 'Running' };
  const owned = ownership(record);
  const review = independentReview(record);
  const publication = staging(record);
  if (owned) progress.ownership = owned;
  if (review) progress.review = review;
  if (publication) progress.staging = publication;
}

function clearFinalEvidence(progress: VerificationProgress) {
  delete progress.review;
  delete progress.staging;
}

function independentReview({ verdict, nativeStarted }: Observation): Step | undefined {
  if (verdict?.kind === 'accepted') return { state: 'passed', detail: 'Accepted' };
  if (verdict?.kind === 'rejected') return { state: 'failed', detail: 'Changes requested' };
  if (verdict?.kind === 'blocked') return { state: 'pending', detail: 'Blocked' };
  if (
    nativeStarted?.role === 'reviewer' ||
    // Historical journals retained the old reviewer activity before role attribution.
    (nativeStarted?.component === 'reviewer' && nativeStarted.activity === 'assessment')
  )
    return { state: 'active', detail: 'In progress' };
}

function staging(record: Observation): Step | undefined {
  if (record.publicationCheckFailure) return { state: 'failed', detail: 'Staging checks failed' };
  if (record.publicationHold)
    return { state: 'failed', detail: 'Staging verification interrupted' };
  if (record.publicationVerification)
    return { state: 'active', detail: 'PR checks passed · Confirming staging' };
  if (record.publication || record.publicationVerificationPending)
    return { state: 'active', detail: 'In progress' };
}

function quietUnfinished(progress: VerificationProgress, waitingForHuman: boolean) {
  for (const key of ['approval', 'ownership', 'checks', 'review', 'staging'] as const) {
    if (key === 'approval' && waitingForHuman) continue;
    if (progress[key]?.state === 'active')
      progress[key] = { state: 'pending', detail: 'Not completed' };
  }
}
