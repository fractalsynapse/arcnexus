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
import { TaskPublication } from './task-publication.js';
import {
  activityCheckpoint,
  activityRepair,
  recordPosition,
  replayableActivity,
  restorePosition,
  retainedActivityCheck,
  supplierRequestRepair,
} from './activity-repair.js';
import {
  assessCandidate,
  plannerCorrection,
  requestPlan,
  prepareTaskWorkspace,
  answerTaskQuestion,
  reviewKey,
} from './assembly.js';
import { reviewedHold, supersededReviewedHold } from './reviewed-hold.js';
import { planCheckpoint, recoverPlanResponse } from './plan-response.js';
import { adoptedActivityPlan, startAssignmentActivity } from './adopted-activity-plan.js';
import {
  stopped,
  type ActivityCheckpoint,
  type Interrupted,
  type Observation,
  type StagingCorrection,
  type StagingRepairRequired,
  type TaskEvent,
  type TaskInput,
  type TaskObserver,
  type TaskOutcome,
  type TaskSession,
  type WorkflowServices,
} from './services.js';

/** Advance a task against its retained decisions and position. */
export class TaskRun {
  readonly evidence: string[] = [];
  private plan?: Plan;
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
  ) {
    this.correctionVerification = new DirectionRepairVerification(
      services.execution,
      session,
      signal,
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
    const resumed = await this.publication.resume();
    if (resumed) return resumed;
    const setup = await this.prepare();
    if (setup) return setup;
    while (true) {
      this.signal.throwIfAborted();
      const before = this.plan!;
      this.plan = adoptedActivityPlan(
        this.session.capture,
        before,
        this.completed,
        (id) => this.activityPositions.get(id) ?? 0,
      );
      if (before !== this.plan) this.session.record({ plan: this.plan });
      const milestone = this.plan.milestones[this.completed];
      if (milestone) {
        const interrupted = await this.executeMilestone(milestone);
        if (interrupted) return interrupted;
        continue;
      }
      const result = await this.review(this.plan!);
      if (result) return result;
    }
  }

  /** Restore accepted work and establish the approved Architect checkpoint before planning. */
  private async prepare(): Promise<TaskOutcome | undefined> {
    const saved = this.session.history?.() ?? [];
    const recorded = saved.findLast((event) => 'assessment' in event)?.assessment;
    if (recorded && this.input.planning !== 'exploration') return recorded;
    this.plan = saved.findLast((event) => 'plan' in event)?.plan;
    const setup = () => prepareTaskWorkspace(this.services, this.session, this.input, this.signal);
    if (this.input.guide || this.input.contributor) await setup();
    if (!this.plan) {
      const planning = await this.startPlanning();
      if (planning) return planning;
    }
    if (!this.input.guide && !this.input.contributor) await setup();
    const held = await this.restore();
    if (held || this.plan!.milestones[this.completed]) return held;
    try {
      return await this.publication.restore();
    } catch (error) {
      return this.publication.recover(error, this.plan!);
    }
  }

  /** Assess the standing goal against staging before admitting work. */
  private async startPlanning() {
    if (this.input.planning) return this.requestPlanner(this.input.planning);
    if (this.input.standing) {
      if (!this.services.execution.observeGoal)
        throw new Error('Standing goal assessment is unavailable in this build');
      this.standing = this.services.execution.observeGoal(this.session, this.signal);
    }
    this.report({
      phase: 'planning',
      message: this.standing
        ? 'Director is assessing the standing goal'
        : 'Director is planning the goal',
      evidence: this.standing ? [this.standing.revision] : undefined,
    });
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
    const restored = restorePosition(events, this.activityPositions, this.rejectedReviews);
    this.completed = restored.completed;
    return this.replayOutcomes(restored.pending);
  }

  /** Recover the latest blocked step once and keep ordinary user retries available. */
  private async replayOutcomes(events: readonly TaskEvent[]) {
    for (const event of events) {
      if ('verdict' in event && event.verdict.kind === 'rejected')
        return this.correct(event.candidate, event.verdict.findings);
      if ('candidateCheckFailure' in event) return this.repairChecks(event.candidateCheckFailure);
      if (!('activation' in event)) continue;
      if (
        !replayableActivity(
          this.session.capture,
          this.plan!.milestones[this.completed],
          event.activation,
        )
      )
        continue;
      if (await supersededReviewedHold(this.session, event.activation, this.signal)) continue;
      const interrupted = await this.applyActivity(event.activation);
      if (interrupted) return interrupted;
    }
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
  private async planResponse(
    propose: () => Promise<unknown>,
    reason?: RevisionFeedback,
    context = reason,
  ): Promise<DirectionResult | Interrupted> {
    return recoverPlanResponse(
      propose,
      (response) => this.validateProposal(response, reason),
      (diagnostic) => this.repairPlan(diagnostic, context),
      this.signal,
      this.evidence,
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
    return this.services.direction.revise(
      this.session,
      this.plan,
      feedback,
      this.signal,
      this.assessmentInput(),
    );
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
    const { plan: previous, completed, activityPositions } = this;
    const checkpoint = planCheckpoint(
      previous,
      plan,
      reason,
      completed,
      activityPositions,
      this.session.capture,
    );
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
  private ask(question: Extract<DirectionResult, { kind: 'question' }>) {
    return answerTaskQuestion(question, this.observer, this.signal, this.report.bind(this));
  }

  /** Preserve progress recorded before a supplier request or other interruption. */
  private async executeMilestone(milestone: Milestone): Promise<TaskOutcome | undefined> {
    const initialAuthority = this.session.capture;
    if (this.input.guide)
      await this.services.agent.approveProtectedChanges?.(this.session, milestone, this.signal);
    if (initialAuthority !== this.session.capture) return;
    const start = this.activityPositions.get(milestone.id) ?? 0;
    const recheck = retainedActivityCheck(this.services, this.session, this.completed, start);
    for (const [index, step] of milestone.steps.entries()) {
      if (step.inapplicable || (step.activity === 'release' && !milestone.intent)) continue;
      this.signal.throwIfAborted();
      const authority = this.session.capture;
      const outcome =
        index < start
          ? await recheck?.(milestone, step.activity, this.signal)
          : await this.activate(milestone, step.activity);
      if (!outcome) continue;
      const record = activityCheckpoint(milestone, index, step.activity, outcome);
      await this.services.execution.checkpoint?.(this.session, record, this.signal);
      this.signal.throwIfAborted();
      const interrupted = await this.applyActivity(record);
      if (interrupted || outcome.kind !== 'completed') return interrupted;
      if (authority !== this.session.capture) return;
    }
    const repair = this.services.execution.completeAssignment?.(this.session, milestone);
    if (repair) return this.repair(repair);
    const verification = await this.retainedVerification(this.plan!, this.completed + 1);
    if (verification) return verification.outcome;
    this.completed++;
    recordPosition(this.session, this.completed, this.activityPositions);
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
    recordPosition(this.session, this.completed, this.activityPositions, result.repair);
    this.report({
      phase: 'activity',
      message: `Repair ${milestone.owner}/${result.repair.activity}: ${result.repair.reason}`,
      evidence: result.repair.evidence,
    });
  }

  /** Report the selected activity before starting the next scoped Agent activation. */
  private activate(milestone: Milestone, activity: Milestone['steps'][number]['activity']) {
    this.report({ phase: 'activity', message: `${milestone.owner}/${activity} (${milestone.id})` });
    if (this.planningMode) return this.services.planner!.apply(this.session, this.signal);
    return startAssignmentActivity(this.services, this.session, milestone, activity, this.signal);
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
    const verification = await this.retainedVerification(plan);
    if (verification) return verification.outcome;
    this.report({ phase: 'verification', message: 'Checking the assembled candidate' });
    try {
      const result = await assessCandidate(
        this.services,
        this.session,
        this.input,
        plan,
        this.signal,
        this.rejectedReviews,
      );
      if ('candidateCheckFailure' in result) return this.repairChecks(result.candidateCheckFailure);
      const { candidate, verdict } = result;
      if (verdict.kind === 'blocked') return stopped('blocked', verdict.reason, verdict.evidence);
      if (verdict.kind === 'rejected') return this.correct(candidate, verdict.findings);
      return await this.publication.publish(candidate, verdict);
    } catch (error) {
      return this.publication.recover(error, plan);
    }
  }

  /** Rewind affected retained work before the correction can enter candidate acceptance. */
  private async retainedVerification(plan: Plan, completed = plan.milestones.length) {
    if (this.planningMode || completed < plan.milestones.length) return;
    const result = await this.correctionVerification.verify(plan);
    if (result?.kind === 'retained-check-repair')
      return { outcome: this.repair(result.activation, result.target) };
    if (result) return { outcome: result };
  }

  /** Rewind a proven owner or ask Direction to sequence a candidate-wide correction. */
  private repairChecks(failure: CandidateCheckFailure) {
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
