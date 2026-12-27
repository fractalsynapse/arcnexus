import { verifyOwnerEnvironments } from './owner-environments.js';
import { validateAvailability } from './architecture-adoption.js';
import { Agent, AgentActivityHold } from '../../agent/src/index.js';
import { foregroundTools } from './foreground-tools.js';
import { architectInvocation } from '../../architecture/src/index.js';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import type { GitHubCredential, WorkCheckpointPublisher } from '../../collaboration/src/index.js';
import { validateActivityFlows, type Architecture } from '../../architecture/src/index.js';
import type { Coordination } from '../../coordination/src/index.js';
import type { Candidate } from '../../verification/src/index.js';
import { type Milestone, type Plan, type PlanActivity } from '../../direction/src/index.js';
import type {
  ActivityCheckpoint,
  TaskInput,
  TaskOutcome,
  TaskSession,
} from '../../workflow/src/index.js';
import { checkpoint, reconcileCheckpoint, stageCheckedTree } from './checkpoint.js';
import { assignmentImplementationRepair, validateAssignmentPlan } from './guided-work.js';
import { candidateDiff, git } from './git.js';
import {
  goalRound,
  observeGoal,
  observeStaging,
  recordAdmission,
  stagingCapture,
  requireCapturedGoal,
} from './goals.js';
import type { CodexHarness } from './codex-harness.js';
import { preflight, type HostConfig } from './host-config.js';
import { ownerEvidenceDigest } from './review-observations.js';
import { registeredContextEvidence } from './context-evidence.js';
import { HostTask, hostTask } from './index.js';
import { requireActivityVerification } from './steward-check.js';
import { recheckStewardActivity, verifyHostActivity } from './steward.js';
import { recordCheckpointProducer, verifyConsumerCheckpoint } from './consumer-checkpoint.js';
import {
  originalRecovery,
  prepareStagingRecovery,
  recoveryGoalCapture,
  refreshStagingRecovery,
} from './staging-recovery.js';
import { refreshArchitecture } from './architecture-edits.js';

import {
  refreshPreparedStaging,
  restorePreparedStaging,
  prepareLandedRepair,
  verifyPreparedStaging,
} from './staging-preparation.js';

/** Reobserve pre-publication approvals even when the Host checkout is already pinned. */
function verifyContinuation(
  continuation: TaskInput['continuation'],
  capture: HostConfig['capture'],
  pinned: boolean,
) {
  if (!continuation) return;
  const { baseline, reconcileStaging } = continuation;
  if (
    capture.source.revision !== baseline ||
    (pinned && !reconcileStaging && observeStaging(capture).revision !== baseline)
  )
    throw new Error('Staging has changed since approval. Start a new Architect run.');
}

/** Admit a clean project at its verified staging head before creating state. */
export class Execution {
  /** Use only trusted architecture, coordination and application storage. */
  constructor(
    private readonly architecture: Architecture,
    private readonly coordination: Coordination,
    private readonly storage: string,
    private readonly runtime?: RuntimeImage,
    private readonly github?: GitHubCredential,
    private readonly harness?: CodexHarness,
    private readonly workCheckpoint?: WorkCheckpointPublisher,
    private readonly collaboration?: HostConfig['collaboration'],
    private readonly testStackSocket?: string,
    private readonly projectTools?: HostConfig['projectTools'],
    private readonly postgresql?: HostConfig['postgresql'],
  ) {}

  /** Resolve the binding and capture the repository before claiming the project lane. */
  async admit(input: TaskInput, signal: AbortSignal, parent?: TaskSession) {
    let config: HostConfig;
    try {
      signal.throwIfAborted();
      config = this.configuration(input, parent);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      return invalid(error instanceof Error ? error.message : String(error));
    }
    return this.claim(config, input, parent);
  }

  /** Claim a child from its verified project writer or admit one foreground invocation. */
  private claim(config: HostConfig, input: TaskInput, parent?: TaskSession) {
    const ancestor = parent && hostTask(parent);
    if (input.priority && !ancestor)
      return invalid('Production outage priority requires a trusted parent task');
    if (ancestor && !this.coordination.owns(config.capture.source.remote, ancestor.journal))
      return invalid('The parent writer belongs to a different project store');
    const journal = this.claimJournal(config, input, ancestor);
    if (!journal)
      return invalid(`Task admission requires the current verified ${config.base} head`);
    if ('activeGoal' in journal)
      return invalid(`Active goal: ${journal.activeGoal} (run ${journal.run})`);
    if (!originalRecovery(journal, input.stagingRecovery)) {
      journal.close();
      return invalid('Staging recovery requires the original receipt and retained execution');
    }
    if (config.runtime) journal.record({ hostRuntime: config.runtime });
    if (input.priority) journal.record({ taskPriority: input.priority });
    recordAdmission(journal, config, input);
    const task = new HostTask(
      { ...config, planning: input.planning, guide: input.guide },
      input.goal,
      journal,
      ancestor,
      input.inbox,
    );
    if (!config.harness && !config.projectTools)
      task.config.projectTools = foregroundTools(task, new Agent(this.architecture));
    return task;
  }

  /** Claim an execution only after validating the complete activity catalog. */
  private claimJournal(config: HostConfig, input: TaskInput, ancestor?: HostTask) {
    const fresh = config.fresh && !input.stagingRecovery;
    const scope =
      input.planning === 'exploration' && !ancestor
        ? `plan:exploration:${config.capture.source.revision}`
        : input.scope;
    return ancestor
      ? ancestor.journal.child(input.goal, scope ?? input.goal, fresh)
      : this.coordination.admit(
          config.capture.source.remote,
          input.goal,
          fresh,
          this.receiptScope(scope, input.continuation),
          Boolean(
            input.architecture || input.scope === 'refine' || input.planning === 'recommendation',
          ),
        );
  }

  /** Retain the logical root identity when an authorized retry uses a new transport receipt. */
  private receiptScope(scope?: string, continuation?: TaskInput['continuation']) {
    const current = this.coordination.exclusiveReceipt;
    if (!current) return scope;
    const receipt = continuation ? continuation.scopeReceipt : current;
    return receipt ? JSON.stringify([receipt, scope]) : scope;
  }

  /** Capture current staging for assessments while retaining ordinary task admission checks. */
  private configuration(input: TaskInput, parent?: TaskSession) {
    const capture = this.architecture.capture(input.directory);
    const fresh = requiresFreshCapture(input, parent);
    const refresh = fresh && (parent || !this.coordination.exclusiveReceipt);
    const selected =
      refresh && !input.continuation?.reconcileStaging
        ? stagingCapture(this.architecture, capture)
        : capture;
    const goals = recoveryGoalCapture(this.architecture, selected, input, this.runtime);
    requireCapturedGoal(goals, input);
    requireActivityFlows(selected);
    validateActivityFlows(selected);
    verifyContinuation(input.continuation, selected, !refresh);
    return {
      ...preflight(selected, this.storage, fresh, this.coordination.independentHosted),
      focusedRecommendation: input.focusedRecommendation,
      documentationDirectories: input.documentationDirectories,
      stagingRecovery: input.stagingRecovery,
      contributor: input.contributor,
      runtime: this.runtime,
      github: this.github,
      harness: this.harness,
      projectTools: this.projectTools,
      workCheckpoint: this.workCheckpoint,
      collaboration: this.collaboration,
      testStackSocket: this.testStackSocket,
      postgresql: this.postgresql,
    };
  }

  /** Adopt an approved guide at a safe activity boundary once its required handlers are available. */
  async applyGuide(session: TaskSession, id: string, signal: AbortSignal) {
    const task = hostTask(session);
    await refreshArchitecture(task, id, signal);
    const selection = architectInvocation(task).architect;
    if (selection) await requireActivityVerification(task, selection, signal);
  }

  /** Bind a guide-only candidate to its approved bytes without scheduling engineering work. */
  guideReview(session: TaskSession, id: string): Plan | undefined {
    const task = hostTask(session);
    const guide = task.guide;
    if (!guide) return;
    const { proposal } = guide;
    const owner = task.capture.project.architect?.component;
    if (
      !owner ||
      proposal.id !== id ||
      proposal.implementation.length ||
      proposal.assignments?.length ||
      !proposal.files.length
    )
      return;
    registeredContextEvidence(task, 'approved-guide', guide);
    const criterion = {
      id: 'exact-approved-guide',
      description: `The candidate matches approved proposal ${proposal.id} at ${proposal.baseline} and contains only its approved file changes.`,
    };
    return {
      focus: { purpose: proposal.purpose, objectives: [], constraints: [] },
      milestones: [{ id: 'approved-guide', owner, criteria: [criterion], steps: [] }],
    };
  }

  /** Read a namespaced goal inventory and recover or start its round. */
  round(directory: string, namespace = 'task') {
    return goalRound(this.architecture, this.coordination, directory, namespace);
  }

  /** Prepare the exact read-only snapshot that the Director will assess. */
  observeGoal(session: TaskSession, signal: AbortSignal) {
    return observeGoal(hostTask(session), signal);
  }

  /** Materialize the task branch at its recovered checkpoint before any steward activation. */
  async prepare(session: TaskSession, issue: string, signal: AbortSignal) {
    const task = hostTask(session);
    await restorePreparedStaging(task, this.architecture, signal);
    if (task.config.stagingRecovery)
      return prepareStagingRecovery(task, this.architecture, issue, signal);
    await task.setupWorkspace(issue, signal);
    if (task.guide) await refreshArchitecture(task, task.guide.proposal.id, signal, false);
    else {
      const prior = task
        .observations<{ architectureAdoption?: { id: string } }>()
        .findLast((event) => event.architectureAdoption)?.architectureAdoption;
      if (prior) await refreshArchitecture(task, prior.id, signal);
      else if (task.journal.stagingReceipt) await admitHostedTools(task, signal);
    }
  }

  /** Reuse the retained issue branch when staging advances before hosted integration. */
  refreshStaging(session: TaskSession, expected: string, observed: string, signal: AbortSignal) {
    return refreshPreparedStaging(
      hostTask(session),
      this.architecture,
      { expected, revision: observed },
      signal,
    );
  }

  /** Continue an observed landing failure on current, descendant staging. */
  prepareStagingCorrection(session: TaskSession, landing: string, signal: AbortSignal) {
    return prepareLandedRepair(hostTask(session), this.architecture, landing, signal);
  }

  /** Read a supplier answer without establishing a delivery issue or writable issue branch. */
  prepareReadOnly(session: TaskSession, signal: AbortSignal) {
    const task = hostTask(session);
    if (!task.worktree) task.planningWorkspace(signal);
  }

  /** Keep approved assignment ownership and dependency order through Director plan revisions. */
  validateAssignments(session: TaskSession, plan: Plan) {
    validateAssignmentPlan(hostTask(session), plan);
  }

  /** Report a repair instead of advancing past missing committed implementation. */
  completeAssignment(session: TaskSession, milestone: Milestone) {
    const task = hostTask(session);
    const repair = assignmentImplementationRepair(task, milestone);
    if (!repair) recordCheckpointProducer(task, milestone);
    return repair;
  }

  /** Prove the approved supplier's exact tree before starting the consumer activity. */
  prepareActivity(
    session: TaskSession,
    milestone: Milestone,
    activity: PlanActivity,
    signal: AbortSignal,
  ) {
    return verifyConsumerCheckpoint(hostTask(session), milestone, activity, signal);
  }

  /** Check retained downstream evidence against current inputs before skipping completed work. */
  recheckCompleted(
    session: TaskSession,
    milestone: Milestone,
    activity: PlanActivity,
    signal: AbortSignal,
  ) {
    return recheckStewardActivity(hostTask(session), milestone, activity, signal);
  }

  /** Execute a milestone's declared Host checkpoint in its scoped verification gate. */
  hostActivity(
    session: TaskSession,
    milestone: Milestone,
    activity: PlanActivity,
    signal: AbortSignal,
  ) {
    return verifyHostActivity(hostTask(session), milestone, activity, signal);
  }

  /** Publish checked bytes and record the cursor for the just-completed activation. */
  async checkpoint(session: TaskSession, activity: ActivityCheckpoint, signal: AbortSignal) {
    const task = hostTask(session);
    await checkpoint(task, activity, signal);
    if (task.guide) await refreshArchitecture(task, task.guide.proposal.id, signal, false);
  }

  /** Index the approved working changes and bind the candidate to its Git tree. */
  async assemble(
    session: TaskSession,
    signal: AbortSignal,
    allowUnchanged = false,
  ): Promise<Candidate> {
    signal.throwIfAborted();
    const task = hostTask(session);
    if (!task.worktree) throw new Error('The plan produced no candidate worktree');
    if (task.config.contributor) await reconcileCheckpoint(task, signal);
    await refreshStagingRecovery(task, this.architecture, signal);
    await verifyPreparedStaging(task, signal);
    const digest = stageCheckedTree(task);
    const unchanged =
      digest === git(task.worktree, 'rev-parse', `${task.config.capture.source.revision}^{tree}`);
    if (unchanged && !allowUnchanged) throw new Error('The plan produced no candidate changes');
    const log = task.store(
      'candidate.diff',
      candidateDiff(task.worktree, task.config.capture.source.revision),
    );
    return {
      digest,
      ...(unchanged ? { unchanged } : {}),
      evidence: [log],
      ownerEvidenceDigest: ownerEvidenceDigest(task.ownerReviewChecks(), digest),
    };
  }
}

/** Fail closed before a hosted steward can write against an unprovisioned catalog. */
async function admitHostedTools(task: HostTask, signal: AbortSignal) {
  try {
    await validateAvailability(task, task.capture, signal);
    const plan = task.history().findLast((e) => 'plan' in e)?.plan;
    if (plan?.milestones.length)
      await verifyOwnerEnvironments(
        task,
        plan.milestones.map((m) => m.owner),
        signal,
      );
  } catch (error) {
    signal.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    task.note({
      capabilityPrerequisite: {
        execution: task.taskID,
        revision: task.capture.source.revision,
        runtime: task.config.runtime,
        reason,
      },
    });
    throw new AgentActivityHold('Hosted capability prerequisite: ' + reason, task.evidence);
  }
}

/** Map unavailable project input to an SDK error without admitting a run. */
function invalid(reason: string): Extract<TaskOutcome, { reason: string }> {
  return { kind: 'invalid', reason, evidence: [] };
}

function requiresFreshCapture(input: TaskInput, parent?: TaskSession) {
  return Boolean(
    parent ||
    input.standing ||
    input.planning ||
    input.architecture ||
    input.productionObservation ||
    input.scope === 'refine',
  );
}

function requireActivityFlows(selected: HostConfig['capture']) {
  if (Object.values(selected.components).some((component) => !component.activityFlow))
    throw new Error(
      'Admission requires explicit component activity flows. Update the project catalog first.',
    );
}
