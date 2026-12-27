import type { MilestoneTimers } from './milestone-timing.js';
import { validateGraphHistory } from './milestone-graph.js';
import { withResponseCorrections, withStewardContribution } from '../../execution/src/index.js';
import {
  decodeAdmittedDirectorResponse,
  DirectorResponseError,
  validateCorrection,
  validatePlan,
  validateRevision,
  type DirectionResult,
  type Feedback,
  type Milestone,
  type Plan,
  type RevisionFeedback,
  type StandingGoalEvidence,
} from '../../direction/src/index.js';
import type { Candidate, CandidateCheckFailure } from '../../verification/src/index.js';
import {
  candidateRepair,
  directionCheckRepair,
  DirectionRepairVerification,
} from './candidate-repair.js';
import { finishContribution, openWork, executeSteps } from './contribution.js';
import { TaskPublication } from './task-publication.js';
import {
  activityRepair,
  recordPosition,
  restorePosition,
  supplierRequestRepair,
} from './activity-repair.js';
import {
  applyApprovedGuide,
  assessCandidate,
  plannerCorrection,
  requestPlan,
  initialPlan,
  planningInput,
  type PlanningContext,
  guideRejection,
  answerTaskQuestion,
  reviewKey,
} from './assembly.js';
import { reviewedHold } from './reviewed-hold.js';
import { replayOutcomes } from './activity-replay.js';
import { planCheckpoint, recoverPlanResponse } from './plan-response.js';
import {
  answerEscalation,
  openEscalation,
  retainedEscalation,
  type PendingEscalation,
} from './plan-escalation.js';
import * as activities from './adopted-activity-plan.js';
import {
  unmeasured,
  stopped,
  type ActivityCheckpoint,
  type Interrupted,
  type Observation,
  type StagingCorrection,
  type StagingRepairRequired,
  type TaskInput,
  type TaskObserver,
  type TaskOutcome,
  type TaskQuestion,
  type TaskSession,
  type WorkflowServices,
} from './services.js';
/** Advance a task against its retained decisions and position. */
export class TaskRun {
  readonly evidence: string[] = [];
  private readonly context: PlanningContext;
  private readonly preparation = new activities.ProtectedPreparation();
  private plan?: Plan;
  private guideReview = false;
  private standing?: StandingGoalEvidence;
  private readonly publication: TaskPublication;
  private correction?: {
    kind: 'stagingRepair' | 'candidateCheckRepair';
    identity: string;
    stagingCorrection?: StagingCorrection;
  };
  private completed = 0;
  private readonly activityPositions = new Map<string, number>();
  private readonly rejectedReviews = new Set<string>();
  private readonly correctionVerification: DirectionRepairVerification;

  /** Apply approved Plan records through Planner, then use normal steward repair after landing. */
  private get planningMode() {
    return this.publication.repairingLanding ? undefined : this.input.planning;
  }

  /** Bind this invocation to one admitted session and cancellation signal. */
  constructor(
    private readonly services: WorkflowServices,
    private readonly session: TaskSession,
    private readonly observer: TaskObserver,
    private readonly signal: AbortSignal,
    private readonly input: TaskInput,
    private readonly timing?: MilestoneTimers,
  ) {
    this.context = { services, session, input, signal };
    this.correctionVerification = new DirectionRepairVerification(
      this.context,
      () => Boolean(this.planningMode),
      this.repair.bind(this),
    );
    this.publication = new TaskPublication(
      services,
      session,
      signal,
      this.report.bind(this),
      (finding, staging) => this.repairRevision('stagingRepair', finding, staging),
    );
  }

  /** Execute accepted milestones, re-plan on feedback and publish only an accepted candidate. */
  async execute(): Promise<TaskOutcome> {
    validateGraphHistory(this.session.history?.() ?? []);
    const resumed = await this.publication.resume();
    if (resumed) return resumed;
    const measure = this.session.measure?.bind(this.session) ?? unmeasured;
    const setup = await measure('preparation', () => this.prepare());
    if (setup) return setup;
    while (true) {
      this.signal.throwIfAborted();
      this.plan = activities.currentPlan(this.session, this.cursor);
      const milestone = this.plan.milestones[this.completed];
      if (milestone) {
        this.timing?.queue(this.plan, this.completed);
        this.timing?.dispatch(milestone.id);
        if (await activities.prepareVerification(this.context, this.cursor)) continue;
        const interrupted = await withStewardContribution(milestone, () =>
          measure('milestone', () => this.executeMilestone(milestone)),
        );
        if (interrupted) return interrupted;
        continue;
      }
      const result = await measure('review', () => this.review(this.plan!));
      if (result) return result;
    }
  }

  /** Restore accepted work and establish the approved Architect checkpoint before planning. */
  private async prepare(): Promise<TaskOutcome | undefined> {
    const saved = this.session.history?.() ?? [];
    const recorded = saved.findLast((event) => 'assessment' in event)?.assessment;
    if (recorded && this.input.planning !== 'exploration') return recorded;
    ({ plan: this.plan, guideReview: this.guideReview } = await initialPlan(this.context));
    const workspace = () => this.publication.prepareWorkspace(this.input);
    const assessment = this.input.planning || this.input.standing;
    let repair = assessment ? undefined : await workspace();
    if (!this.plan) {
      const planning = await this.startPlanning();
      if (planning) return planning;
    }
    if (assessment) repair = await workspace();
    const held = await this.restore();
    if (held || (!repair && this.plan!.milestones[this.completed])) return held;
    try {
      return await this.publication.restore(repair);
    } catch (error) {
      return this.publication.recover(error, this.plan!);
    }
  }

  /** Assess the standing goal against staging before admitting work. */
  private async startPlanning() {
    if (this.input.planning) return this.requestPlanner(this.input.planning);
    this.standing = planningInput(this.context, this.report.bind(this));
    return this.acceptPlan(() =>
      this.services.direction.plan(this.session, this.signal, this.standing),
    );
  }

  /** Preserve the same proposal inputs and commit path for initial and corrective Planner runs. */
  private async requestPlanner(
    mode: NonNullable<TaskInput['planning']>,
    findings?: Extract<Feedback, { kind: 'rejection' }>['findings'],
  ) {
    const inputs = {
      mode,
      progress: this.report.bind(this),
      signal: this.signal,
      draft: this.input.guideDraft,
    };
    const planner = this.services.planner;
    const decision = findings
      ? await plannerCorrection(planner!, this.session, this.plan!, inputs, findings, this.evidence)
      : await requestPlan(planner, this.session, inputs);
    return 'kind' in decision ? decision : this.commitPlan(decision);
  }

  /** Recover the accepted cursor and resume pending recorded outcomes. */
  private async restore(): Promise<TaskOutcome | undefined> {
    const events = this.session.history?.() ?? [];
    const restored = restorePosition(
      events,
      this.activityPositions,
      this.rejectedReviews,
      this.guideReview ? this.input.reviewTree : undefined,
    );
    this.completed = restored.completed;
    const pending = retainedEscalation(restored.pending);
    if (pending) return this.resumeEscalation(pending);
    return replayOutcomes(this.context, restored.pending, {
      cursor: () => this.cursor,
      correct: this.correct.bind(this),
      repair: this.repairChecks.bind(this),
      activity: this.applyActivity.bind(this),
    });
  }

  /** Expose the accepted cursor to preparation and replay. */
  private get cursor() {
    return { plan: this.plan!, completed: this.completed, positions: this.activityPositions };
  }

  /** Persist a checkpoint before exposing it to the observer. */
  private report(observation: Observation) {
    if (observation.evidence) this.evidence.push(...observation.evidence);
    this.session.record(observation);
    if (!this.session.listen || !this.observer.event) this.observer.progress(observation);
    this.signal.throwIfAborted();
  }

  /** Keep the prior cursor when Direction needs a human answer or a validated plan revision. */
  private async acceptPlan(
    propose: () => Promise<unknown>,
    reason?: RevisionFeedback,
  ): Promise<TaskOutcome | undefined> {
    let result = await this.planResponse(propose, reason);
    const pending =
      result.kind === 'plan' &&
      this.plan &&
      openEscalation(this.session, this.plan, result.plan, this.completed, reason);
    if (pending) return this.resumeEscalation(pending);
    while (result.kind === 'question') {
      const feedback = await this.ask(result);
      if ('reason' in feedback) return feedback;
      this.session.record({ feedback });
      result = await this.planResponse(() => this.directionReply(feedback), reason, feedback);
    }
    if ('reason' in result) return result;
    if (result.kind === 'satisfied') {
      const assessment = { ...result, commit: this.standing!.revision };
      this.session.record({ assessment });
      return assessment;
    }
    return this.commitPlan(result.plan, reason);
  }

  /** Repair distinct validation findings with Direction and hold an unchanged repeated finding. */
  private planResponse(
    propose: () => Promise<unknown>,
    reason?: RevisionFeedback,
    context = reason,
  ): Promise<DirectionResult | Interrupted> {
    const validate = (response: unknown) => this.validateProposal(response, reason);
    const repair = (diagnostic: string) => this.repairPlan(diagnostic, context);
    return withResponseCorrections(() =>
      recoverPlanResponse(propose, validate, repair, this.signal, this.evidence),
    );
  }

  /** Retain the exact diagnostic and original sequencing finding before returning to its caller. */
  private repairPlan(diagnostic: string, context?: RevisionFeedback) {
    const feedback: Feedback = {
      kind: 'plan-repair',
      diagnostic,
      ...(context ? { original: context } : {}),
    };
    this.session.record({ feedback });
    this.report({ phase: 'planning', message: `Director proposal requires repair: ${diagnostic}` });
    return this.directionReply(feedback);
  }

  /** Carry the same accepted plan and assessment inputs into each Direction reply. */
  private directionReply(feedback: Feedback) {
    const { services, session, plan, signal } = this;
    return services.direction.revise(session, plan, feedback, signal, this.assessmentInput());
  }

  /** Check proposal shape, plan rules and preservation of any already accepted work. */
  private validateProposal(response: unknown, reason?: RevisionFeedback): DirectionResult {
    this.signal.throwIfAborted();
    const result = decodeAdmittedDirectorResponse(response, this.assessmentInput());
    if (result.kind !== 'plan') return result;
    try {
      validatePlan(this.session.capture, result.plan, this.completed);
      if (this.input.guide)
        this.services.execution.validateAssignments?.(this.session, result.plan);
      if (this.plan)
        validateRevision(this.plan, result.plan, this.completed, this.activityPositions);
      if (reason?.kind === 'rejection')
        validateCorrection(result.plan, this.completed, reason.findings, this.session.capture);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new DirectorResponseError(error.message, { cause: error });
    }
    return result;
  }

  /** Limit the no-work outcome to the initial standing-goal assessment. */
  private assessmentInput() {
    return this.plan ? undefined : this.standing;
  }

  /** Admit a validated plan only when its supplier sequence can advance. */
  private commitPlan(plan: Plan, reason?: RevisionFeedback): Interrupted | undefined {
    const checkpoint = planCheckpoint(this.session, this.cursor, plan, reason);
    if ('kind' in checkpoint) return checkpoint;
    this.plan = plan;
    this.session.record({
      ...checkpoint,
      ...(this.correction && {
        [this.correction.kind]: this.correction.identity,
        stagingCorrection: this.correction.stagingCorrection,
      }),
    });
  }

  /** Ask through the foreground observer and retain unanswered questions. */
  private ask(question: Extract<DirectionResult, { kind: 'question' }>, gate?: TaskQuestion) {
    return answerTaskQuestion(question, this.observer, this.signal, this.report.bind(this), gate);
  }

  /** Return the exact external observation to the activity without reopening Direction. */
  private async resumeEscalation(pending: PendingEscalation) {
    const blocked = await answerEscalation(this.session, pending, this.ask.bind(this));
    return blocked ?? this.commitPlan(pending.question.plan);
  }

  /** Execute the captured sequence and reflect on the completed contribution. */
  private async executeMilestone(milestone: Milestone): Promise<TaskOutcome | undefined> {
    const initialAuthority = this.session.capture;
    await this.preparation.prepare(this.context, this.cursor);
    if (initialAuthority !== this.session.capture) return;
    const context = { ...this.context, input: { ...this.input, planning: this.planningMode } };
    const work = openWork(context, milestone);
    const result = await work.run(() =>
      executeSteps(context, milestone, {
        start: this.activityPositions.get(milestone.id) ?? 0,
        position: this.completed,
        report: this.report.bind(this),
        completed: this.applyActivity.bind(this),
      }),
    );
    if (!result || 'kind' in result) return result;
    if ('milestone' in result) return this.applyActivity(result);
    const verification = await this.correctionVerification.verify(this.plan!, this.completed + 1);
    if (verification) return verification.outcome;
    const closed = await finishContribution(this.context, work, milestone);
    if ('outcome' in closed) return this.repair(closed);
    const final = ++this.completed === this.plan!.milestones.length;
    const milestoneTiming = this.timing?.accept(milestone.id, final);
    recordPosition(this.session, this.completed, this.activityPositions, {
      milestoneTiming,
      milestoneClosed: closed,
    });
  }

  /** Advance completion, persist local repair, or sequence an explicit escalation. */
  private async applyActivity(activation: ActivityCheckpoint) {
    const { milestone, index, step, outcome } = activation;
    const rejected = supplierRequestRepair(this.plan!, activation);
    if (rejected) {
      this.report(rejected);
      return;
    }
    if (outcome.kind === 'repair') return this.repair(activation);
    if (outcome.kind === 'blocked') {
      return reviewedHold(this.session, activation, (feedback) => this.revise(feedback));
    }
    if (outcome.kind === 'question') {
      const feedback = await this.ask(outcome);
      if ('reason' in feedback) return feedback;
      this.session.record({ feedback });
      return;
    }
    if (outcome.kind === 'supplier') return this.revise({ ...outcome, requester: milestone });
    if (outcome.kind === 'escalation')
      return this.revise({ ...outcome, requester: milestone, activity: step });
    this.report({ phase: 'activity', message: `Completed ${step}`, evidence: outcome.evidence });
    this.activityPositions.set(milestone, index + 1);
    recordPosition(this.session, this.completed, this.activityPositions);
  }

  /** Commit the rewind and its diagnostic together so interruption cannot replay a repair. */
  private repair(activation: ActivityCheckpoint, target = this.completed) {
    const milestone = this.plan!.milestones[target]!;
    const result = activityRepair(
      this.session.capture,
      milestone,
      activation,
      this.session.history?.() ?? [],
    );
    if ('kind' in result) return result;
    result.repair.revalidateDownstream = target < this.completed || undefined;
    this.completed = target;
    this.activityPositions.set(milestone.id, result.index);
    recordPosition(this.session, this.completed, this.activityPositions, { repair: result.repair });
    this.report({
      phase: 'activity',
      message: `Repair ${milestone.owner}/${result.repair.activity}: ${result.repair.reason}`,
      evidence: result.repair.evidence,
    });
  }

  /** Persist Director feedback and accept its new sequence before any further activation. */
  private async revise(feedback: RevisionFeedback) {
    this.session.record({ feedback });
    this.report({
      phase: 'planning',
      message:
        this.correction?.kind === 'candidateCheckRepair'
          ? 'Director is routing a failed candidate check for repair'
          : `Director is considering ${feedback.kind} feedback`,
    });
    return this.acceptPlan(() => this.directionReply(feedback), feedback);
  }

  /** Evaluate one assembled candidate and keep a rejected candidate out of delivery. */
  private async review(plan: Plan): Promise<TaskOutcome | undefined> {
    try {
      await applyApprovedGuide(this.context);
      const verification = await this.correctionVerification.verify(plan);
      if (verification) return verification.outcome;
      this.report({ phase: 'verification', message: 'Checking the assembled candidate' });
      const result = await assessCandidate(this.context, plan, this.rejectedReviews);
      if ('kind' in result) return result;
      if ('candidateCheckFailure' in result) return this.repairChecks(result.candidateCheckFailure);
      const { candidate, verdict } = result;
      if (verdict.kind === 'blocked') return stopped('blocked', verdict.reason, verdict.evidence);
      if (verdict.kind === 'rejected') return this.correct(candidate, verdict.findings);
      return await this.publication.publish(candidate, verdict);
    } catch (error) {
      return this.publication.recover(error, plan);
    }
  }

  /** Rewind a proven owner or ask Direction to sequence a candidate-wide correction. */
  private repairChecks(failure: CandidateCheckFailure) {
    if (this.guideReview) return stopped('blocked', failure.reason, failure.evidence);
    const plan = this.plan!;
    const local = !this.planningMode && candidateRepair(this.session.capture, plan, failure);
    if (local) return this.repair(local.activation, local.target);
    return this.repairRevision('candidateCheckRepair', directionCheckRepair(plan, failure));
  }

  /** Append a correction only when the work or failed evidence has materially changed. */
  private async repairRevision(
    kind: NonNullable<TaskRun['correction']>['kind'],
    {
      identity,
      message,
      evidence,
      findings,
    }: Pick<StagingRepairRequired, 'identity' | 'message' | 'evidence' | 'findings'>,
    stagingCorrection?: StagingCorrection,
  ) {
    if (this.guideReview) return stopped('blocked', message, evidence);
    if (this.session.history?.().some((event) => 'plan' in event && event[kind] === identity))
      return stopped('blocked', message, evidence);
    this.correction = { kind, identity, stagingCorrection };
    try {
      if (kind === 'candidateCheckRepair' && this.planningMode)
        return await this.requestPlanner(this.planningMode, findings);
      return await this.revise({ kind: 'rejection', findings });
    } finally {
      this.correction = undefined;
    }
  }

  /** Hold delivery and route criterion-linked rejection evidence to Direction. */
  private async correct(
    candidate: Candidate,
    findings: Extract<Feedback, { kind: 'rejection' }>['findings'],
  ) {
    if (this.guideReview) return guideRejection(findings);
    this.rejectedReviews.add(reviewKey(candidate));
    this.report({
      phase: 'verification',
      message: 'Reviewer rejected criteria',
      evidence: findings.flatMap((finding) => finding.evidence),
    });
    if (this.planningMode) return this.requestPlanner(this.planningMode, findings);
    return this.revise({ kind: 'rejection', findings });
  }
}
