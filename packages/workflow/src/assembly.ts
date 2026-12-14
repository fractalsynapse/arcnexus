import {
  stopped,
  type Observation,
  type TaskEvent,
  type TaskInput,
  type TaskObserver,
  type TaskQuestion,
  type TaskSession,
  type WorkflowServices,
} from './services.js';
import { recheckDirectionRepair } from './candidate-repair.js';
import { validateVerdict, type Candidate, type Verdict } from '../../verification/src/index.js';
import {
  validatePlan,
  type DirectionResult,
  type Plan,
  type Rejection,
} from '../../direction/src/index.js';

/** Bind assembly review identity to the exact tree and material evidence presented. */
export function reviewKey(candidate: Candidate) {
  return `${candidate.digest}:${candidate.ownerEvidenceDigest ?? ''}`;
}

/** Apply approved guides after prerequisites, then assemble exactly the tree the independent Reviewer sees. */
export async function assembleCandidate(
  services: WorkflowServices,
  session: TaskSession,
  input: TaskInput,
  signal: AbortSignal,
) {
  if (input.guide) {
    if (!services.execution.applyGuide)
      throw new Error('Approved architecture application is unavailable');
    await services.execution.applyGuide(session, input.guide, signal);
  }
  return services.execution.assemble(session, signal, Boolean(input.standing || input.inbox));
}

type RetainedAssessment = Exclude<
  Awaited<ReturnType<typeof recheckDirectionRepair>>,
  undefined | 'passed'
>;
type CandidateAssessment = Extract<TaskEvent, { candidate: Candidate }>;

/** Bind the independent verdict to the exact assembled candidate and current evidence. */
export async function assessCandidate(
  services: WorkflowServices,
  session: TaskSession,
  input: TaskInput,
  plan: Plan,
  signal: AbortSignal,
  rejected: ReadonlySet<string>,
): Promise<CandidateAssessment | RetainedAssessment> {
  let candidate = await assembleCandidate(services, session, input, signal);
  signal.throwIfAborted();
  const recheck =
    !input.planning && (await recheckDirectionRepair(services, session, plan, signal));
  if (recheck && recheck !== 'passed') return recheck;
  if (recheck === 'passed') {
    const { execution } = services;
    if (!execution.refreshCandidateEvidence)
      return stopped('blocked', 'Unable to bind retained check evidence to the candidate');
    candidate = execution.refreshCandidateEvidence(session, candidate);
  }
  if (rejected.has(reviewKey(candidate)))
    throw new Error('Correction repeated a rejected candidate and its review evidence');
  return recordAssessment(services.verification, session, plan, candidate, signal);
}

/** Keep verification results durable before Workflow can repair or deliver a candidate. */
async function recordAssessment(
  verification: WorkflowServices['verification'],
  session: TaskSession,
  plan: Plan,
  candidate: Candidate,
  signal: AbortSignal,
): Promise<CandidateAssessment | ReturnType<typeof interruptedVerdict>> {
  const verdict = await verification.assess(session, plan, candidate, signal);
  signal.throwIfAborted();
  if (verdict.kind !== 'check-failed') validateVerdict(plan, candidate, verdict);
  const outcome: CandidateAssessment =
    verdict.kind === 'check-failed'
      ? { candidate, candidateCheckFailure: verdict }
      : { candidate, verdict };
  session.record(outcome);
  signal.throwIfAborted();
  return verdict.kind === 'blocked' ? interruptedVerdict(verdict) : outcome;
}

/** Keep a provider failure recoverable on the ordinary hosted retry path. */
function interruptedVerdict(verdict: Extract<Verdict, { kind: 'blocked' }>) {
  return stopped(verdict.providerFailure ? 'failed' : 'blocked', verdict.reason, verdict.evidence);
}

/** Record an unchanged assessment or publish a changed tree through the existing service. */
export async function deliverAcceptedCandidate(
  services: WorkflowServices,
  session: TaskSession,
  candidate: Candidate,
  verdict: Extract<Verdict, { kind: 'accepted' }>,
  signal: AbortSignal,
  report: (event: Observation) => void,
) {
  if (candidate.unchanged) {
    const assessment = {
      kind: 'satisfied' as const,
      commit: session.capture.source.revision,
      summary: 'Independent review accepted the checks on the unchanged staging tree',
      evidence: verdict.evidence,
    };
    session.record({ assessment });
    return assessment;
  }
  report({
    phase: 'delivery',
    message: 'Reviewer accepted the candidate',
    evidence: verdict.evidence,
  });
  return services.delivery.integrate(session, candidate, verdict, signal);
}

/** Bind a corrected Planner proposal to its original criteria before the host commits it. */
export async function plannerCorrection(
  planner: NonNullable<WorkflowServices['planner']>,
  session: TaskSession,
  prior: Plan,
  { mode, progress, signal, draft }: PlanInput,
  findings: readonly Rejection[],
  evidence: readonly string[],
) {
  if (draft)
    return stopped('blocked', 'Verification did not accept the exact guide edit.', evidence);
  const decision = await planner.propose(session, mode, progress, signal, findings);
  if ('kind' in decision)
    return stopped('blocked', 'Planner correction has no eligible guide change', evidence);
  const correction = {
    ...decision.milestones[0]!,
    id: `planner-correction-${prior.milestones.length}`,
    criteria: prior.milestones[0]!.criteria,
  };
  const revised = { ...prior, milestones: [...prior.milestones, correction] };
  validatePlan(session.capture, revised);
  return revised;
}

interface PlanInput {
  mode: NonNullable<TaskInput['planning']>;
  progress: TaskObserver['progress'];
  signal: AbortSignal;
  draft?: TaskInput['guideDraft'];
}

/** Prepare either a mapping or an exact human-authored draft through Planner. */
export async function requestPlan(
  planner: WorkflowServices['planner'],
  session: TaskSession,
  { mode, progress, signal, draft }: PlanInput,
) {
  if (!planner) return stopped('invalid', 'Planner is unavailable in this build');
  if (draft && !planner.proposeDraft)
    return stopped('invalid', 'Guide draft delivery is unavailable');
  const decision = draft
    ? await planner.proposeDraft!(session, draft, progress, signal)
    : await planner.propose(session, mode, progress, signal);
  if ('kind' in decision) session.record({ assessment: decision });
  else validatePlan(session.capture, decision);
  return decision;
}

/** Prepare the shared issue workspace, or the detached checkout for a supplier answer. */
export async function prepareTaskWorkspace(
  { direction, execution }: WorkflowServices,
  session: TaskSession,
  input: TaskInput,
  signal: AbortSignal,
) {
  if (input.inbox && execution.prepareReadOnly) {
    execution.prepareReadOnly(session, signal);
    return;
  }
  if (!direction.track || !execution.prepare) {
    if (input.guide) throw new Error('Approved architecture workspace is unavailable');
    return;
  }
  const issue = await direction.track(session, signal);
  await execution.prepare(session, issue, signal);
}

/** Retain an unanswered Director or steward question as a blocked task outcome. */
export async function answerTaskQuestion(
  question: Extract<DirectionResult, { kind: 'question' }>,
  observer: TaskObserver,
  signal: AbortSignal,
  report: TaskObserver['progress'],
  gate?: TaskQuestion,
) {
  report({ phase: 'question', message: question.question, evidence: question.evidence });
  const answer = await observer.answer?.(question.question, signal, gate);
  signal.throwIfAborted();
  return answer?.trim()
    ? { kind: 'answer' as const, question: question.question, answer, evidence: question.evidence }
    : stopped('blocked', question.question, question.evidence);
}

/** Retain a direct guide review across publication recovery without creating assignments. */
export interface PlanningContext {
  services: WorkflowServices;
  session: TaskSession;
  input: TaskInput;
  signal: AbortSignal;
}
export async function initialPlan({ services, session, input, signal }: PlanningContext) {
  const plan = session.history?.().findLast((event) => 'plan' in event)?.plan;
  if (input.guide || input.contributor)
    await prepareTaskWorkspace(services, session, input, signal);
  const guide = input.guide && services.execution.guideReview?.(session, input.guide);
  if (!guide || plan?.milestones.some(({ steps }) => steps.length))
    return { plan, guideReview: false };
  if (!plan)
    session.record({
      plan: guide,
      position: { completed: guide.milestones.length, activities: {} },
    });
  return { plan: plan ?? guide, guideReview: true };
}

/** Keep a rejected exact guide at its approval boundary. */
export function guideRejection(
  findings: Extract<
    import('../../direction/src/index.js').Feedback,
    { kind: 'rejection' }
  >['findings'],
) {
  return stopped(
    'blocked',
    'Independent review rejected the exact approved guide.',
    findings.flatMap(({ evidence }) => evidence),
  );
}

/** Resolve Director assessment inputs and report the corresponding planning mode. */
export function planningInput(
  { input, services, session, signal }: PlanningContext,
  report: (event: Observation) => void,
) {
  const observe = services.execution.observeGoal;
  if (input.standing && !observe)
    throw new Error('Standing goal assessment is unavailable in this build');
  const standing = input.standing ? services.execution.observeGoal!(session, signal) : undefined;
  report({
    phase: 'planning',
    message: standing ? 'Director is assessing the standing goal' : 'Director is planning the goal',
    evidence: standing ? [standing.revision] : undefined,
  });
  return standing;
}
