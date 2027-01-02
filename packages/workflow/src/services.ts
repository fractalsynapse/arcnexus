import type { HumanQuestionDetails } from '../../architecture/src/browser.js';
import type { ArchitectureDraft } from '../../architecture/src/file-draft.js';
import type { HoldContext } from '../../execution/src/index.js';
import type { RoundCount } from './round-count.js';
import type { StandingGoal } from '../../planner/src/inventory.js';
import type { ArchitectureDecision, Capture } from '../../architecture/src/index.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import type { Journal, JournalEvent, RunMeasurements } from '../../coordination/src/index.js';
import type {
  DirectionResult,
  Feedback,
  Milestone,
  Plan,
  PlanActivity,
  Rejection,
  StandingGoalEvidence,
  StewardCheckFailure,
} from '../../direction/src/index.js';
import type {
  Candidate,
  CandidateCheckFailure,
  Verdict,
  VerificationResult,
} from '../../verification/src/index.js';

export interface TaskInput {
  directory: string;
  goal: string;
  scope?: string;
  priority?: 'production-outage';
  standing?: boolean;
  goalRecord?: string;
  contributor?: { pr: string; head: string; principal: string };
  planning?: 'exploration' | 'objective' | 'recommendation';
  focusedRecommendation?: boolean;
  documentationDirectories?: string[];
  guideDraft?: import('../../planner/src/guide-draft.js').GuideDraft;
  architecture?: boolean;
  productionObservation?: true;
  continuation?: import('../../coordination/src/architecture-continuation.js').ArchitectureContinuation;
  stagingRecovery?: import('../../coordination/src/index.js').StagingRecovery;
  guide?: string;
  reviewTree?: string;
  inbox?: { owner: string; question: string };
}

export interface Observation {
  assignmentActivity?: {
    owner: string;
    activity: string;
    milestone: string;
    contribution?: string;
  };
  phase: 'planning' | 'activity' | 'verification' | 'delivery' | 'question';
  message: string;
  evidence?: readonly string[];
}

export interface StagingCorrection {
  failure: string;
  tree: string;
  diagnosis: string;
}

export interface TaskQuestion {
  scope: string;
  question: string;
  details?: HumanQuestionDetails;
  review?: import('../../coordination/src/workflow-review.js').WorkflowReview;
}

export interface EscalationQuestion {
  gate: TaskQuestion;
  evidence: readonly string[];
  plan: Plan;
}

export interface TaskObserver {
  readonly submittedAt?: number;
  progress(observation: Observation): void;
  completeRound?(outcome: RoundOutcome): Promise<void>;
  event?(event: JournalEvent): void;
  measurements?(measurements: ReturnType<RunMeasurements['snapshot']>): void;
  shouldYield?(): Promise<boolean>;
  answer?(question: string, signal: AbortSignal, gate?: TaskQuestion): Promise<string | undefined>;
}

export type TaskOutcome =
  | { kind: 'merged'; commit: string; evidence: readonly string[] }
  | { kind: 'planned'; commit: string; summary: string; evidence: readonly string[] }
  | { kind: 'satisfied'; commit: string; summary: string; evidence: readonly string[] }
  | {
      kind: 'invalid' | 'blocked' | 'failed' | 'cancelled' | 'yielded';
      resume?: 'staging';
      reason: string;
      evidence: readonly string[];
    };

export interface RefinementProgress {
  invocation: string;
  total: RoundCount;
  round: RoundCount;
  phase: 'Plan' | 'Architect' | 'Run' | 'complete';
  goal?: number;
  inventory?: readonly StandingGoal[];
  outcome?: TaskOutcome;
}

export interface CompletedRefinementRound {
  invocation: string;
  round: RoundCount;
  report: string;
  findings: readonly string[];
  measurements: readonly string[];
  evidence: readonly string[];
}

export interface VerificationReview {
  requester?: string;
  stage: Milestone;
  expected: unknown;
  index: number;
}

export type TaskEvent =
  | Observation
  | { retainedVerification: string }
  | { taskPriority: NonNullable<TaskInput['priority']> }
  | { invocation: { startedAt: string } }
  | { milestoneTiming: import('./milestone-timing.js').MilestoneTiming }
  | { refinement: RefinementProgress }
  | { completedRound: CompletedRefinementRound }
  | {
      plan: Plan;
      graph?: import('./milestone-graph.js').GraphRevision;
      supplier?: SupplierLink;
      stagingRepair?: string;
      candidateCheckRepair?: string;
      stagingCorrection?: StagingCorrection;
    }
  | {
      position: {
        completed: number;
        accepted?: readonly string[];
        activities: Readonly<Record<string, number>>;
      };
      milestoneClosed?: MilestoneClosure;
      repair?: ActivityRepair;
      verificationReview?: VerificationReview;
    }
  | { candidate: Candidate; verdict: Verdict }
  | { candidate: Candidate; candidateCheckFailure: CandidateCheckFailure }
  | { feedback: Feedback }
  | { escalationQuestion: EscalationQuestion }
  | { escalationQuestion: EscalationQuestion; feedback: Extract<Feedback, { kind: 'answer' }> }
  | {
      actor: { component: string; activity: string };
      clarification: TaskQuestion & { answer?: string; evidence?: string };
    }
  | { activation: ActivityCheckpoint }
  | { recoveredAnswer: { activation: ActivityCheckpoint; ordinal: number; evidence: string } }
  | { capabilityResolution: { activation: ActivityCheckpoint; ordinal: number } }
  | { reviewedHold: HoldContext }
  | { reflectionOutcome: Extract<TaskOutcome, { kind: 'merged' | 'planned' | 'satisfied' }> }
  | {
      taskInterruption: Interrupted & {
        route: 'infrastructure' | 'prerequisite' | 'admission' | 'interrupted' | 'provider-refusal';
        provider?: { turn: string; activation: string };
        assignment?: string;
      };
    }
  | { reflectionRecorded: true }
  | { assessment: Extract<TaskOutcome, { kind: 'satisfied' | 'planned' }> };

export interface TaskSession {
  isolatedTrial?(signal: AbortSignal): Promise<
    | {
        node: string;
        startedAt: number;
        evidence: string;
        priorDeadline?: number;
        probe?: import('./milestone-timing.js').ProbeResolution;
        answer?: import('./milestone-timing.js').MilestoneTiming['answer'];
        prepareAnswer?(): void;
        rejectAnswer?(error: Error): void;
      }
    | undefined
  >;
  resolveCapability?(activation: ActivityCheckpoint, signal: AbortSignal): Promise<boolean>;
  agentLimits?(signal: AbortSignal): AsyncIterable<number>;
  measure?: Journal['measure'];
  readonly signal?: AbortSignal;
  readonly capture: Capture;
  readonly goal: string;
  readonly evidence?: readonly string[];
  record(event: TaskEvent): void;
  finish(outcome: TaskOutcome): void;
  documentProgress?(outcome: TaskOutcome, signal: AbortSignal): Promise<void>;
  close(): void;
  cleanup?(): void;
  history?(): readonly TaskEvent[];
  childOutcome?(goal: string, scope: string): TaskOutcome | undefined;
  ask?: TaskObserver['answer'];
  listen?(observer: NonNullable<TaskObserver['event']>): void;
}

/** Return exact staging findings to the accepted task plan before independent review. */
export class StagingRepairRequired extends AgentActivityHold {
  /** Carry the stable input identity and original owner criteria through ordinary correction. */
  constructor(
    message: string,
    evidence: readonly string[],
    readonly identity: string,
    readonly findings: readonly Rejection[],
  ) {
    super(message, evidence);
  }
}

/** Hold the current task position while the requested human answer is unavailable. */
export class ClarificationRequired extends AgentActivityHold {
  /** Carry the immutable question artifact into the blocked task outcome. */
  constructor(message: string, evidence: readonly string[]) {
    super(message, evidence);
  }
}

export type Interrupted = Extract<TaskOutcome, { reason: string }>;

/** Record a held gate, failed run or invalid admission with its evidence. */
export function stopped(
  kind: Interrupted['kind'],
  reason: string,
  evidence: readonly string[] = [],
): Interrupted {
  return { kind, reason, evidence };
}

/** Preserve the exact diagnostic when cancellation, a question, or an error stops execution. */
export function interruptedRun(error: unknown, signal: AbortSignal, evidence?: readonly string[]) {
  const reason = error instanceof Error ? error.message : String(error);
  const kind = signal.aborted
    ? 'cancelled'
    : error instanceof AgentActivityHold
      ? 'blocked'
      : 'failed';
  const refs =
    error instanceof AgentActivityHold
      ? [...new Set([...(evidence ?? []), ...error.evidence])]
      : evidence;
  return stopped(kind, reason, refs);
}

export type ActivityOutcome =
  | {
      kind: 'completed';
      evidence: readonly string[];
      answer?: string;
      summary?: string;
      commitMessage?: { subject: string; body: string };
    }
  | {
      kind: 'repair';
      activity: PlanActivity;
      reason: string;
      evidence: readonly string[];
      input?: string;
      failedCheck?: StewardCheckFailure;
    }
  | Omit<Extract<Feedback, { kind: 'supplier' }>, 'requester'>
  | Omit<Extract<Feedback, { kind: 'escalation' }>, 'requester'>
  | Extract<DirectionResult, { kind: 'question' }>
  | {
      kind: 'blocked';
      reason: string;
      evidence: readonly string[];
      failedCheck?: StewardCheckFailure;
      holdContext?: HoldContext;
    };

/** Identify an explicit link to the requester while preserving host-generated check corrections. */
export function selfLinkedSupplier(
  request: { kind: string; milestone?: unknown; failedCheck?: unknown },
  requester?: string,
) {
  return (
    request.kind === 'supplier' &&
    !request.failedCheck &&
    requester === request.milestone &&
    requester !== undefined
  );
}

export interface SupplierLink {
  milestone: string;
  request: Extract<Feedback, { kind: 'supplier' }>;
}

export interface ActivityCheckpoint {
  milestone: string;
  owner: string;
  index: number;
  step: PlanActivity;
  outcome: ActivityOutcome;
}

export interface ActivityRepair {
  revalidateDownstream?: true;
  milestone: string;
  activity: string;
  reason: string;
  input?: string;
  evidence: readonly string[];
}

export interface GoalRound {
  id: number;
  receiptScoped?: boolean;
  goals: readonly StandingGoal[];
  completed?(goal: StandingGoal, scope: string): CompletedGoalOutcome | undefined;
  finish(): void;
}

export type CompletedGoalOutcome = Extract<TaskOutcome, { kind: 'merged' | 'satisfied' }>;

export interface RoundOutcome {
  kind: 'round';
  round: number;
  completed: boolean;
  goals: readonly { id: string; outcome: TaskOutcome }[];
}

export interface Contribution {
  release?(signal: AbortSignal): Promise<void>;
  readonly deliveryConflict?: string;
  run<T>(work: () => Promise<T>): Promise<T>;
  integrate(
    signal: AbortSignal,
  ): Promise<{ kind: 'integrated'; head: string } | { kind: 'conflict'; diagnostic: string }>;
}
export interface MilestoneClosure {
  id: string;
  owner: string;
  checkpoint?: string;
}
export interface WorkflowServices {
  reflect?(
    session: TaskSession,
    outcome: string,
    signal: AbortSignal,
    milestone?: string,
  ): Promise<void>;
  architecture?: {
    propose(
      session: TaskSession,
      feedback: string | undefined,
      signal: AbortSignal,
      draft?: ArchitectureDraft,
    ): Promise<ArchitectureDecision>;
  };
  execution: {
    round?(directory: string, namespace?: string): GoalRound;
    applyGuide?(session: TaskSession, id: string, signal: AbortSignal): Promise<void>;
    guideReview?(session: TaskSession, id: string): Plan | undefined;
    observeGoal?(session: TaskSession, signal: AbortSignal): StandingGoalEvidence;
    prepare?(session: TaskSession, issue: string, signal: AbortSignal): Promise<void>;
    refreshStaging?(
      session: TaskSession,
      expected: string,
      observed: string,
      signal: AbortSignal,
    ): Promise<void>;
    prepareStagingCorrection?(
      session: TaskSession,
      landing: string,
      signal: AbortSignal,
    ): Promise<void>;
    prepareReadOnly?(session: TaskSession, signal: AbortSignal): void;
    validateAssignments?(session: TaskSession, plan: Plan): void;
    prepareActivity?(
      session: TaskSession,
      milestone: Milestone,
      activity: PlanActivity,
      signal: AbortSignal,
    ): Promise<Extract<ActivityOutcome, { kind: 'blocked' }> | undefined>;
    completeAssignment?(session: TaskSession, milestone: Milestone): ActivityCheckpoint | undefined;
    recheckCompleted?(
      session: TaskSession,
      milestone: Milestone,
      activity: PlanActivity,
      signal: AbortSignal,
    ): Promise<Extract<ActivityOutcome, { kind: 'repair' | 'blocked' }> | undefined>;
    hostActivity?(
      session: TaskSession,
      milestone: Milestone,
      activity: PlanActivity,
      signal: AbortSignal,
    ): Promise<ActivityOutcome>;
    checkpoint?(
      session: TaskSession,
      activity: ActivityCheckpoint,
      signal: AbortSignal,
    ): Promise<void>;
    admit(
      input: TaskInput,
      signal: AbortSignal,
      parent?: TaskSession,
    ): Promise<TaskSession | Extract<TaskOutcome, { reason: string }>>;
    assemble(
      session: TaskSession,
      signal: AbortSignal,
      allowUnchanged?: boolean,
    ): Promise<Candidate>;
  };
  planner?: {
    proposeDraft?: import('../../planner/src/index.js').Planner['proposeDraft'];
    propose(
      session: TaskSession,
      mode: NonNullable<TaskInput['planning']>,
      progress: TaskObserver['progress'],
      signal: AbortSignal,
      findings?: readonly Rejection[],
    ): Promise<Plan | Extract<TaskOutcome, { kind: 'planned' }>>;
    apply(session: TaskSession, signal: AbortSignal): Promise<ActivityOutcome>;
  };
  direction: {
    track?(session: TaskSession, signal: AbortSignal): Promise<string>;
    plan(
      session: TaskSession,
      signal: AbortSignal,
      standing?: StandingGoalEvidence,
    ): Promise<unknown>;
    revise(
      session: TaskSession,
      plan: Plan | undefined,
      feedback: Feedback,
      signal: AbortSignal,
      standing?: StandingGoalEvidence,
    ): Promise<unknown>;
  };
  agent: {
    verificationPrerequisite?(
      session: TaskSession,
      consumer: Milestone,
      pending: readonly Milestone[],
    ): VerificationReview | undefined;
    approveProtectedChanges?(
      session: TaskSession,
      milestone: Milestone,
      signal: AbortSignal,
    ): Promise<void>;
    execute(
      session: TaskSession,
      milestone: Milestone,
      activity: PlanActivity,
      signal: AbortSignal,
    ): Promise<ActivityOutcome>;
  };
  verification: {
    assess(
      session: TaskSession,
      plan: Plan,
      candidate: Candidate,
      signal: AbortSignal,
    ): Promise<VerificationResult>;
  };
  delivery: {
    contribution?(session: TaskSession, milestone: Milestone, signal: AbortSignal): Contribution;
    resume?(
      session: TaskSession,
      signal: AbortSignal,
      progress: TaskObserver['progress'],
    ): Promise<TaskOutcome | undefined>;
    integrate(
      session: TaskSession,
      candidate: Candidate,
      verdict: Extract<Verdict, { kind: 'accepted' }>,
      signal: AbortSignal,
    ): Promise<TaskOutcome>;
  };
}

/** Bind timing to a stable milestone without parsing progress text. */
export function assignmentStart(milestone: Milestone, activity: string): Observation {
  return {
    phase: 'activity',
    assignmentActivity: {
      owner: milestone.owner,
      activity,
      milestone: milestone.id,
      contribution: milestone.contribution,
    },
    message: `${milestone.owner}/${activity} (${milestone.id})`,
  };
}

/** Run the same work when an adapter has no timing journal. */
export function unmeasured<T>(_phase: string, work: () => Promise<T>) {
  return work();
}
