import { completeSequence, recheckSequence } from './sequence-checks.js';
import { reconcileTesting } from './prediction-repair.js';
import { sharedProducerEvidence } from './consumer-checkpoint.js';
import { withSupplierPreparation, preparedSupplier } from './supplier-preparation.js';
import { withResponseCorrections } from './correction-turns.js';

import { InvalidAgentResponse, type Agent } from '../../agent/src/index.js';
import {
  supplierLinkDiagnostic,
  type Milestone,
  type PlanActivity,
  type StewardCheckFailure,
} from '../../direction/src/index.js';
import {
  ClarificationRequired,
  localRepairIndex,
  localRepairTargets,
  type ActivityOutcome,
  type TaskSession,
} from '../../workflow/src/index.js';
import { hostTask, type HostTask } from './index.js';
import { citedAssemblyChecks, correctionFinding, escalationDecision } from './correction.js';
import type { CheckResult } from './check.js';
import type { ContextRefresh } from './activation.js';
import { archiveResearch, archiveContext } from './research-archive.js';
import { formatterAvailable, materializeEdits } from './formatter.js';
import { CheckedEditOwnershipRefusal, StaleCheckedEdit } from './edits.js';
import { InvalidCodexResponse } from './codex.js';
import {
  expectationRepair,
  repairCheckTarget,
  checkFailureSignature,
  currentDiagnostics,
  stewardInput,
  stewardReplyInput,
  type StewardScope,
} from './steward-check.js';
import {
  decodeSteward,
  escalationCriterionDiagnostic,
  StewardResponseError,
  type StewardResult,
} from './steward-response.js';
import { taskPlan } from './task-records.js';
import { retainedSupplierRepair, supplierAssignment } from './supplier-context.js';
import { predictionRepair, stewardProgress } from './steward-progress.js';
import { retainedTesting } from './testing-rewind.js';
import { establishedTestingRed } from './testing-red.js';
import { retainedEvidence } from './context-evidence.js';
import { retainStewardHold, reviewedReplyInput, type StewardOutcome } from './hold-context.js';
import { checkedCorrectionProgress } from './hold-progress.js';

import { approvedAssignment, requireAdoptedBindings } from './guided-work.js';

/** Expose recorded check facts without assigning a repair procedure to the actor. */
function correctionState(task: HostTask, scope: StewardScope, failed: StewardCheckFailure) {
  if (!failed.diagnostic && failed.status === 0)
    return failed.expected === 'fail'
      ? { required: 'pass', unexpectedPass: true }
      : { required: 'pass', recheckPending: true };
  const establishedRed = failed.diagnostic ? undefined : establishedTestingRed(task, scope, failed);
  const diagnosticLines = failed.diagnostic
    ? undefined
    : currentDiagnostics(task, scope, failed.log);
  return {
    required: failed.expected,
    ...(establishedRed && { establishedRed }),
    ...(diagnosticLines && { diagnosticLines }),
  };
}

/** Run one Steward Agent activity and perform only the checked actions it requested. */
export async function steward(
  agent: Agent,
  session: TaskSession,
  milestone: Milestone,
  activity: StewardScope['activity'],
  signal: AbortSignal,
): Promise<StewardOutcome> {
  const task = hostTask(session);
  if (!task.worktree) throw new Error('Steward activation requires a prepared worktree');
  requireAdoptedBindings(task, milestone, activity);
  const before = task.evidence.length;
  const scope = { owner: milestone.owner, activity };
  if (activity === 'testing') await reconcileTesting(task, scope, task.pendingCheck(scope));
  const correction = task.pendingCheck(scope);
  const result = await withSupplierPreparation(task, milestone, signal, () =>
    withResponseCorrections(() => requestSteward(task, agent, milestone, scope, signal), milestone),
  ).catch((error: unknown) => stewardQuestionOutcome(task, milestone, error, signal));
  const outcome =
    result.kind === 'completed'
      ? await completeSteward(task, milestone, scope, result, correction, signal, before)
      : {
          ...result,
          ...supplierEvidence(result, scope.owner, correction),
          evidence: task.evidence.slice(before),
          ...(result.kind === 'repair' ? { input: stewardInput(task.observations()) } : {}),
        };
  return retainStewardHold(task, milestone, scope, outcome);
}

// Only the Host can attach a consumer failure to a foreign request.
function supplierEvidence(
  result: { kind: string; owner?: string },
  owner: string,
  failure?: StewardCheckFailure,
) {
  if (result.kind === 'supplier' && result.owner !== owner && failure?.expected === 'pass')
    return { failedCheck: { ...failure, owner } };
  return {};
}

/** Expose an actual unanswered host gate following rejection without treating other errors as holds. */
function stewardQuestionOutcome(
  task: HostTask,
  milestone: Milestone,
  error: unknown,
  signal: AbortSignal,
): Extract<ActivityOutcome, { kind: 'blocked' }> {
  if (
    signal.aborted ||
    !(error instanceof ClarificationRequired) ||
    correctionFinding(task.history(), milestone)?.kind !== 'rejection'
  )
    throw error;
  return { kind: 'blocked', reason: error.message, evidence: error.evidence };
}

/** Reconcile requested effects and mandatory verification before reporting contribution completion. */
async function completeSteward(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  result: Extract<StewardResult, { kind: 'completed' }>,
  correction: StewardCheckFailure | undefined,
  signal: AbortSignal,
  before: number,
): Promise<ActivityOutcome> {
  const missing = predictionRepair(task, milestone, scope.activity);
  if (missing) return missing;
  const failed = await completeSequence(task, milestone, scope, result.checks, correction, signal);
  const evidence = task.evidence.slice(before);
  return failed
    ? stewardCheckOutcome(task, milestone, failed, correction, evidence)
    : {
        kind: 'completed',
        evidence,
        ...(result.answer && { answer: result.answer }),
        ...(result.summary && { summary: result.summary }),
        ...(result.commitMessage && { commitMessage: result.commitMessage }),
      };
}

/** Revalidate a retained activity without another model activation when its evidence still passes. */
export async function recheckStewardActivity(
  task: HostTask,
  milestone: Milestone,
  activity: PlanActivity,
  signal: AbortSignal,
) {
  const before = task.evidence.length;
  const scope = { owner: milestone.owner, activity };
  const correction = task.pendingCheck(scope);
  const missing = predictionRepair(task, milestone, activity);
  if (missing) return missing;
  const failed = await recheckSequence(
    task,
    milestone,
    { ...scope, activityVerification: { mode: 'revalidation' } },
    signal,
  );
  if (failed)
    return stewardCheckOutcome(task, milestone, failed, correction, task.evidence.slice(before));
}

/** Run only the scoped checks of a declared Host activity. Publication is task-wide. */
export async function verifyHostActivity(
  task: HostTask,
  milestone: Milestone,
  activity: string,
  signal: AbortSignal,
): Promise<ActivityOutcome> {
  const before = task.evidence.length;
  requireAdoptedBindings(task, milestone, activity);
  return (
    (await recheckStewardActivity(task, milestone, activity, signal)) ?? {
      kind: 'completed',
      evidence: task.evidence.slice(before),
    }
  );
}

/** Return failed checks to their caller and hold unchanged failures without new progress. */
function stewardCheckOutcome(
  task: HostTask,
  milestone: Milestone,
  failed: StewardCheckFailure,
  correction: StewardCheckFailure | undefined,
  evidence: readonly string[],
) {
  const { id, expected, status, log } = failed;
  const reason = failed.diagnostic ?? `Operation ${id} exited ${status}; expected ${expected}`;
  const activity = repairCheckTarget(task.capture, milestone, failed.activity);
  const unchanged =
    correction?.id === id && !checkedCorrectionProgress(task, milestone, correction.log, log);
  if (!activity || unchanged)
    return {
      kind: 'blocked' as const,
      reason: activity
        ? reason
        : `${reason}. No activity through this checkpoint has an owned edit operation.`,
      failedCheck: failed,
      evidence: correction ? [correction.log, ...evidence] : evidence,
    };
  return {
    kind: 'repair' as const,
    activity,
    input: `${stewardInput(task.observations())}:${checkFailureSignature(log, task)}`,
    reason,
    failedCheck: failed,
    evidence,
  };
}

/** Repair one invalid reply with the same steward before any requested effects are applied. */
async function requestSteward(
  task: ReturnType<typeof hostTask>,
  agent: Agent,
  milestone: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
): Promise<StewardResult> {
  let diagnostic: string | undefined;
  const seen = new Set<string>();
  while (true) {
    try {
      const assignment = await stewardAssignment(task, milestone, scope, signal);
      const reply = await askSteward(task, agent, milestone, scope, assignment, signal, diagnostic);
      signal.throwIfAborted();
      return await applyStewardReply(task, scope, reply, assignment, signal, milestone);
    } catch (error) {
      if (!repairableReply(error)) throw error;
      signal.throwIfAborted();
      if (seen.has(replyRepairIdentity(error, task, milestone, scope)))
        return {
          kind: 'blocked',
          reason: `Steward reply repair failed: ${error.message}`,
          evidence: [],
        };
      diagnostic = error.message;
      seen.add(replyRepairIdentity(error, task, milestone, scope));
      recordReplyRepair(task, scope, error);
    }
  }
}

/** Retain the exact response or checked-edit refusal before returning it to the caller. */
function recordReplyRepair(task: HostTask, scope: StewardScope, error: Error) {
  const edit = error instanceof CheckedEditOwnershipRefusal || error instanceof StaleCheckedEdit;
  task.note({
    stewardRepair: {
      scope,
      diagnostic: error.message,
      evidence: task.evidence.at(-1),
      operation: edit ? 'checked-edit' : 'steward-response',
      ...(error instanceof CheckedEditOwnershipRefusal
        ? { path: error.path, owners: error.owners }
        : {}),
    },
  });
}

/** Match a rejected reply class against checked progress rather than repeated prose. */
function replyRepairIdentity(
  error: Error,
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
) {
  const finding = error instanceof InvalidAgentResponse ? error.identity : error.message;
  const input =
    correctionFinding(task.history(), milestone)?.kind === 'rejection'
      ? reviewedReplyInput(task, milestone, scope)
      : stewardReplyInput(task.observations());
  return JSON.stringify([finding, input]);
}

/** Restrict retries to rejected replies with no checked edits applied. */
function repairableReply(error: unknown): error is Error {
  return (
    error instanceof StewardResponseError ||
    error instanceof InvalidCodexResponse ||
    error instanceof StaleCheckedEdit ||
    error instanceof CheckedEditOwnershipRefusal
  );
}

function scopedReply(
  task: HostTask,
  scope: StewardScope,
  reply: unknown,
  assignment: Awaited<ReturnType<typeof stewardAssignment>>,
) {
  const { shell } = task.capture.inspect(scope.owner, scope.activity).grants;
  const result = decodeSteward(
    reply,
    [...shell.verification, ...(shell.optionalChecks ?? [])],
    assignment.failedCheck,
    assignment.currentChecks?.map(({ id }) => id),
  );
  if (result.kind === 'completed')
    for (const { id, expected } of result.checks) {
      if (expected === 'fail' && shell.verification.includes(id))
        throw new StewardResponseError('Required command ' + id + ' must pass');
      expectationRepair(task, id, { ...scope, expected });
    }
  return result;
}

/** Give the owner its exact failing check and log when activating correction work. */
async function askSteward(
  task: ReturnType<typeof hostTask>,
  agent: Agent,
  milestone: Milestone,
  scope: StewardScope,
  assignment: Awaited<ReturnType<typeof stewardAssignment>>,
  signal: AbortSignal,
  responseRepair?: string,
): Promise<unknown> {
  return task.activate(
    agent,
    { component: scope.owner, activity: scope.activity },
    {
      assignment: {
        ...assignment,
        ...archiveContext(task, scope),
        ...(responseRepair ? { responseRepair } : {}),
      },
      milestone: {
        id: milestone.id,
        step: milestone.steps.find((step) => step.activity === scope.activity),
      },
      acceptance: milestone.criteria,
      evidence: retainedEvidence(task, [task.pendingCheck(scope)?.log]),
    },
    signal,
    stewardContinuation(task, milestone, scope, signal),
  );
}

/** Reuse the canonical caller builder after research or clarification without losing complete answers. */
function stewardContinuation(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
): ContextRefresh {
  return async (input) => ({
    ...input,
    assignment: {
      ...(input.assignment as Record<string, unknown>),
      ...(await stewardAssignment(task, milestone, scope, signal)),
      ...archiveContext(task, scope),
    },
    evidence: [
      ...new Set([
        ...(input.evidence ?? []),
        ...retainedEvidence(task, [task.pendingCheck(scope)?.log]),
      ]),
    ],
  });
}

/** Attach the recorded reason a correction was scheduled, alongside any required recheck. */
async function stewardAssignment(
  task: ReturnType<typeof hostTask>,
  milestone: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
) {
  const history = task.history();
  const finding = correctionFinding(history, milestone);
  const suppliers = supplierAssignment(task, history, milestone, scope.activity, finding);
  const failedCheck = task.pendingCheck(scope);
  const from = milestone.steps.findIndex(({ activity }) => activity === scope.activity);
  return {
    intent: milestone.intent,
    contribution: milestone.contribution,
    escalation: escalationDecision(history, milestone.id, scope.activity),
    repairTargets: localRepairTargets(task.capture, milestone, from - 1),
    approvedAssignment: approvedAssignment(task, milestone),
    ...retainedSupplierRepair(task, milestone, scope.activity, history),
    ...responseShape(scope.activity !== 'review' && formatterAvailable(task)),
    ...suppliers,
    ...supplierEvidenceContext(task, milestone),
    ...stewardProgress(history, milestone, task.capture, scope),
    retainedTesting: retainedTesting(task, scope),
    inbox: task.inbox,
    answerRequired: task.inbox?.owner === milestone.owner || suppliers.answerRequired,
    failedCheck,
    correction: failedCheck ? correctionState(task, scope, failedCheck) : undefined,
    ...(await correctionChecks(task, scope, finding, signal)),
  };
}

/** Refresh checks cited by a final rejection and attach the latest applicable owner observation. */
async function correctionChecks(
  task: HostTask,
  scope: StewardScope,
  finding: ReturnType<typeof correctionFinding>,
  signal: AbortSignal,
) {
  const currentChecks: CheckResult[] = [];
  const ownerCheck =
    finding || scope.activity === 'review'
      ? task.ownerReviewChecks().findLast(({ scope: observed }) => observed.owner === scope.owner)
      : undefined;
  if (finding && ['implementation', 'review'].includes(scope.activity)) {
    const acceptance = task.capture.inspectChecks('acceptance').shell.verification;
    for (const id of citedAssemblyChecks(task.observations(), finding, acceptance))
      currentChecks.push(await task.check(id, signal));
  }
  return {
    currentChecks,
    ownerCheck,
  };
}

/** Describe the bounded steward responses carried by the task prompt. */
function responseShape(formatter: boolean) {
  return {
    response: {
      completed: {
        kind: 'completed',
        summary: 'string',
        answer: 'string if requested',
        commitMessage: { subject: 'string', body: 'string' },
      },
      repair: { kind: 'repair', activity: 'repairTargets member', reason: 'string' },
    },
    requests: { formatAvailable: formatter },
  };
}

/** Validate the reply and its complete edit batch before applying any writes. */
async function applyStewardReply(
  task: ReturnType<typeof hostTask>,
  scope: StewardScope,
  reply: unknown,
  assignment: Awaited<ReturnType<typeof stewardAssignment>>,
  signal: AbortSignal,
  milestone: Milestone,
) {
  const result = scopedReply(task, scope, reply, assignment);
  validateActivityTransition(task, milestone, scope, result);
  if (result.kind === 'completed' && assignment.answerRequired && !result.answer)
    throw new StewardResponseError(
      'Include the complete response to the supplied question in answer.',
    );
  if (result.kind !== 'completed' || (!result.edits.length && !result.archiveResearch?.length))
    return result;
  if (scope.activity === 'review') throw new Error('Checked edits are unavailable during review');
  const edits = await materializeEdits(task, scope.owner, result.edits, signal);
  edits.push(...archiveResearch(task, scope.owner, result.archiveResearch ?? []));
  if (edits.length) task.edits(scope.owner, scope.activity, edits);
  return result;
}

/** Reject an inconsistent supplier or unavailable rewind before Workflow records the transition. */
function validateActivityTransition(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  result: StewardResult,
) {
  const diagnostic = supplierLinkDiagnostic(taskPlan(task), {
    ...result,
    requester: milestone.id,
  });
  if (diagnostic) throw new StewardResponseError(diagnostic);
  if (result.kind === 'completed' && milestone.intent !== undefined && !result.summary)
    throw new StewardResponseError('Summarize this activity and the evidence for its result.');
  const escalation = escalationCriterionDiagnostic(result, milestone.criteria);
  if (escalation) throw new StewardResponseError(escalation);
  if (result.kind !== 'repair') return;
  const from = milestone.steps.findIndex(({ activity }) => activity === scope.activity);
  if (localRepairIndex(task.capture, milestone, from - 1, result.activity) !== undefined) return;
  const available = localRepairTargets(task.capture, milestone, from - 1);
  throw new StewardResponseError(
    `Unavailable local repair: ${scope.owner}/${result.activity}; available rewind targets: ${available.join(', ') || 'none'}. Finish the current activity; do not jump forward or skip an incomplete Step.`,
  );
}

function supplierEvidenceContext(task: HostTask, milestone: Milestone) {
  if (!milestone.checkpointFrom) return;
  const supplierBaseline = preparedSupplier(task, milestone);
  return { supplierBaseline, producerRegression: sharedProducerEvidence(task, milestone) };
}
