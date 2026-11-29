import { z } from 'zod';
import { checkMatches } from '../../execution/src/check-result.js';
import type { HostTask } from '../../execution/src/index.js';
import { readObjectiveDecision } from '../../planner/src/objective-review.js';
import type { ArchitectureReviewDecision } from '../../architecture/src/review.js';
import type { ExecutionPhase } from './execution-resources.js';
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
type Observation = {
  architectureDelivery?: string;
  architectureProposal?: { proposal?: { id: string; baseline: string } };
  architectureDecision?: ArchitectureReviewDecision;
  clarification?: Gate;
  recommendationAssessment?: { selected?: readonly unknown[] };
  operation?: { name?: string; phase?: string };
  check?: Check;
  phase?: string;
  verification?: { checks?: readonly Check[] };
  nativeStarted?: { component?: string; activity?: string; role?: string };
  verdict?: { kind?: string };
  publication?: unknown;
  publicationObserved?: { pull?: unknown };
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
  for (const { root, record } of scopedObservations(events, execution, phase)) {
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

/** Keep supplier evidence out of the main decision while including the Architect delivery child. */
function* scopedObservations(
  events: readonly JournalEvent[],
  execution: string,
  phase: ExecutionPhase,
) {
  const entries = events.map((frame) => ({
    ...frame,
    record: frame.observation as Observation | null,
  }));
  const roots = new Set(entries.filter(({ taskID }) => taskID === execution).map(({ run }) => run));
  const delivery = entries.findLastIndex(
    ({ taskID, record }) => taskID === execution && !!record?.architectureDelivery,
  );
  for (const [index, { taskID, parent, record }] of entries.entries()) {
    if (!record) continue;
    const root = taskID === execution;
    const deliveryChild =
      phase === 'architect' &&
      delivery >= 0 &&
      index > delivery &&
      parent !== undefined &&
      roots.has(parent);
    if (root || deliveryChild) yield { root, record };
  }
}

function approval(
  record: Observation,
  phase: ExecutionPhase,
  proposal?: NonNullable<Observation['architectureProposal']>['proposal'],
): Step | undefined {
  const gate = record.clarification;
  if (phase === 'plan') return objectiveApproval(gate, record.recommendationAssessment);
  const choice = record.architectureDecision;
  if (choice && choice.id === proposal?.id && choice.baseline === proposal.baseline)
    return approvalDecision(choice.action);
  if (
    record.architectureProposal ||
    (gate?.review && 'kind' in gate.review && gate.answer === undefined)
  )
    return { state: 'active', detail: 'Awaiting approval' };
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

function independentReview({ verdict, nativeStarted }: Observation): Step | undefined {
  if (verdict?.kind === 'accepted') return { state: 'passed', detail: 'Accepted' };
  if (verdict?.kind === 'rejected') return { state: 'failed', detail: 'Changes requested' };
  if (verdict?.kind === 'blocked') return { state: 'pending', detail: 'Blocked' };
  if (
    nativeStarted?.role === 'reviewer' ||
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
  if (
    record.publication ||
    record.publicationObserved?.pull ||
    record.publicationVerificationPending
  )
    return { state: 'active', detail: 'In progress' };
}

function quietUnfinished(progress: VerificationProgress, waitingForHuman: boolean) {
  for (const key of ['approval', 'ownership', 'checks', 'review', 'staging'] as const) {
    if (key === 'approval' && waitingForHuman) continue;
    if (progress[key]?.state === 'active')
      progress[key] = { state: 'pending', detail: 'Not completed' };
  }
}
