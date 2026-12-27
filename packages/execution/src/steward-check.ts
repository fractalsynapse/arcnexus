import { replayPredictions } from './sequence-replay.js';
import { investigation, obligationHistory } from './obligation.js';
import { schedule } from './check-order.js';
import { StewardResponseError, type StewardResult } from './steward-response.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Feedback, Milestone, StewardCheckFailure } from '../../direction/src/index.js';
import { verifiedCheck, type CheckResult, type CheckScope } from './check.js';
import { AgentActivityHold, InvalidAgentResponse } from '../../agent/src/index.js';
import { canEdit, type ActivitySelection, type Capture } from '../../architecture/src/index.js';
import { localRepairTargets } from '../../workflow/src/index.js';
import type { HostTask } from './index.js';
import { correctedRoute, establishedTestingRed } from './testing-red.js';
import type { Clarification } from './clarifications.js';
import type { ResearchResult } from './research.js';

export type StewardScope<Activity extends string = StewardCheckFailure['activity']> =
  CheckScope<Activity>;

type VerificationMode = 'required' | 'captured-applicability' | 'preflight';
type CheckRequirement = { id: string } | VerificationMode | undefined;

type CheckFailure<Activity extends string> = Omit<StewardCheckFailure, 'activity'> & {
  activity: Activity;
  prerequisiteReason?: string;
};

/** Preserve the setup failure separately when the requested command never ran. */
function failureDetails(check: CheckResult) {
  return {
    ...(check.predictionReview?.reason ? { predictionReview: check.predictionReview } : {}),
    ...(check.diagnostic ? { diagnostic: check.diagnostic } : {}),
    ...(check.prerequisite && check.reason ? { prerequisiteReason: check.reason } : {}),
  };
}

interface CheckEvent {
  obligation?: { retired?: { id: string; log: string }[] };
  feedback?: Feedback;
  check?: CheckResult;
  scope?: StewardScope<string>;
  owner?: string;
  checkExpectationRepair?: {
    scope: StewardScope;
    id: string;
    log: string;
    expected?: 'pass' | 'fail';
    redLog?: string;
  };
  edits?: readonly { path: string; before: string | null; after: string | null }[];
}

interface AnswerEvent {
  clarification?: Clarification;
  researchResult?: ResearchResult;
}

/** Reconstruct unresolved operations in order; passing another check cannot erase a failure. */
export function pendingStewardCheck<Activity extends string>(
  events: readonly unknown[],
  scope: StewardScope<Activity>,
  id?: string,
  capture?: Capture,
) {
  const obligations = obligationHistory(events, scope).filter((e) => !investigation(e, capture));
  const pending = new Map<string, CheckFailure<Activity>>();
  for (const event of obligations as readonly CheckEvent[]) {
    const feedback = event.feedback;
    if (
      feedback?.kind === 'supplier' &&
      (feedback.failedCheck?.owner ?? feedback.owner) === scope.owner &&
      feedback.failedCheck?.activity === scope.activity &&
      !pending.has(feedback.failedCheck.id)
    )
      pending.set(feedback.failedCheck.id, { ...feedback.failedCheck, activity: scope.activity });
    if (
      event.checkExpectationRepair?.scope.owner === scope.owner &&
      event.checkExpectationRepair.scope.activity === scope.activity
    )
      observeExpectationRepair(pending, event);
    observeCheck(pending, event, scope);
  }
  if (capture && scope.activity === 'testing')
    for (const failure of pending.values())
      if (correctedRoute(capture, obligations as readonly CheckEvent[], scope.owner, failure))
        pending.delete(failure.id);
  return id ? pending.get(id) : [...pending.values()].at(-1);
}

/** Apply only an acknowledged expectation correction to the original unresolved observation. */
function observeExpectationRepair<Activity extends string>(
  pending: Map<string, CheckFailure<Activity>>,
  event: CheckEvent,
) {
  const repair = event.checkExpectationRepair;
  const prior = repair && pending.get(repair.id);
  if (
    repair &&
    prior?.log === repair.log &&
    ((prior.expected === 'fail' && prior.status === 0 && !repair.redLog) ||
      (prior.expected === 'pass' &&
        prior.status > 0 &&
        repair.expected === 'fail' &&
        repair.redLog))
  )
    pending.set(repair.id, { ...prior, expected: repair.expected ?? 'pass' });
}

/** Resolve each operation against its original pending expectation, including legacy feedback. */
function observeCheck<Activity extends string>(
  pending: Map<string, CheckFailure<Activity>>,
  event: CheckEvent,
  scope: StewardScope<Activity>,
) {
  const { check, scope: observed } = event;
  if (
    observed?.owner !== scope.owner ||
    observed.activity !== scope.activity ||
    !check?.id ||
    typeof check.status !== 'number'
  )
    return;
  if (observed.expected === 'fail' && verifiedCheck(check, 'fail'))
    for (const prior of event.obligation?.retired ?? [])
      if (pending.get(prior.id)?.log === prior.log) pending.delete(prior.id);
  const expected = pending.get(check.id)?.expected ?? observed.expected;
  if (!expected) return;
  pending.delete(check.id);
  if (!verifiedCheck(check, expected))
    pending.set(check.id, {
      activity: scope.activity,
      id: check.id,
      expected,
      status: check.status,
      log: check.log,
      ...failureDetails(check),
    });
}

/** Read only this execution's retained failure, never an arbitrary file named by a check. */
export function currentDiagnostics(task: HostTask, scope: StewardScope, log: string) {
  if (!task.evidence.includes(log)) return;
  const { resources } = task.capture.inspect(scope.owner, scope.activity).grants;
  if (!resources.includes('execution_evidence')) return;
  const text = task.journal.readArtifact(log)?.toString('utf8');
  if (!text) return;
  const { lines, details } = failureDiagnostics(text);
  const unique = new Set([...lines, ...details.flatMap((detail) => detail.split('\n'))]);
  if (unique.size) return [...unique];
}

function failureDiagnostics(text: string) {
  const lines = text
    .split('\n')
    .filter((line) => /(?:^not ok \d+ - |error TS\d+:|^\s*(?:error:|Error:|FAIL\b))/.test(line));
  const details = text.match(/^ {2}error:[^\n]*(?:\n(?: {4}.*|[ \t]*))*/gm) ?? [];
  return { lines, details };
}

/** Compare actual failure diagnostics while ignoring TAP numbering and transient process paths. */
export function checkFailureSignature(log: string, task?: Pick<HostTask, 'journal'>) {
  const text = task?.journal.readArtifact(log)?.toString('utf8') ?? readFileSync(log, 'utf8');
  const { lines, details } = failureDiagnostics(text);
  const normalized = (lines.length ? [...lines, ...details].join('\n') : text)
    .replace(/not ok \d+ - /g, 'not ok - ')
    .replace(/\([^\n]*?\d+,\d+\)/g, '')
    .replace(/\/[^\s]*?\/(?:worktree|measure-worktree)\//g, '')
    .replace(/\/tmp\/[\w.-]+/g, '/tmp/<temporary>')
    .replace(/:\d+:\d+/g, '')
    .trim();
  return createHash('sha256').update(normalized).digest('hex');
}

/** Recognize checked task-input changes, including supplier contributions, since the diagnosis. */
export function correctionMadeProgress(
  events: readonly unknown[],
  log: string,
  paths?: readonly string[],
) {
  const recorded = events as readonly CheckEvent[];
  const observed = recorded.findLastIndex(({ check }) => check?.log === log);
  const edits = recorded.slice(observed + 1).flatMap((event) => event.edits ?? []);
  if (!paths) return edits.some(({ before, after }) => before !== after);
  const changes = new Map<string, { before: string | null; after: string | null }>();
  for (const edit of edits) {
    if (!paths.includes(edit.path)) continue;
    const original = changes.get(edit.path);
    changes.set(edit.path, { before: original ? original.before : edit.before, after: edit.after });
  }
  return [...changes.values()].some(({ before, after }) => before !== after);
}

/** Identify the latest secured task edit inputs without copying their contents. */
export function stewardInput(events: readonly unknown[]) {
  const files = new Map<string, string | null>();
  for (const event of events as readonly CheckEvent[]) {
    for (const edit of event.edits ?? []) files.set(edit.path, edit.after);
  }
  return createHash('sha256')
    .update(JSON.stringify([...files].sort()))
    .digest('hex');
}

/** Include completed caller knowledge without treating repeated answers or artifacts as progress. */
export function stewardReplyInput(events: readonly unknown[]) {
  const answers = new Set<string>();
  for (const { clarification, researchResult } of events as readonly AnswerEvent[]) {
    if (clarification?.answer !== undefined)
      answers.add(
        JSON.stringify([
          'clarification',
          clarification.scope,
          clarification.question,
          clarification.answer,
        ]),
      );
    if (researchResult)
      answers.add(
        JSON.stringify([
          'research',
          researchResult.request.id,
          researchResult.digest,
          researchResult.unavailable,
        ]),
      );
  }
  return createHash('sha256')
    .update(JSON.stringify([stewardInput(events), [...answers].sort()]))
    .digest('hex');
}

/** Correct a prediction against actual evidence, retaining every required recheck and original result. */
export function expectationRepair(
  task: HostTask,
  id: string,
  scope: StewardScope<string>,
  observed?: CheckResult,
) {
  const pending = pendingStewardCheck(task.observations(), scope, id, task.capture);
  if (!pending || pending.expected === scope.expected) return;
  const redLog =
    scope.expected === 'fail' ? establishedTestingRed(task, scope, pending) : undefined;
  const { expected, log, status } = pending;
  const unexpectedPass = scope.expected === 'pass' && expected === 'fail' && status === 0;
  if (observed && (!unexpectedPass || observed.log === log || !verifiedCheck(observed, 'pass')))
    return;
  if (!unexpectedPass && !redLog)
    throw new StewardResponseError(
      `Cannot change the required recheck for ${id}: expected ${expected}`,
    );
  return {
    checkExpectationRepair: {
      scope,
      id,
      log,
      expected: scope.expected,
      ...(redLog ? { redLog } : {}),
    },
  };
}

/** Run the requested checks and stop at the first unexpected result. */
export async function performChecks<Activity extends string>(
  task: HostTask,
  scope: StewardScope<Activity>,
  checks: readonly Pick<StewardCheckFailure, 'id' | 'expected'>[],
  correction: CheckRequirement,
  signal: AbortSignal,
): Promise<CheckFailure<Activity> | undefined> {
  const pairs =
    scope.activityVerification && checks.length > 1
      ? task.capture.inspectVerification(scope.owner, scope.activity).grants.shell.parallelWith
      : undefined;
  const failures = await schedule(
    checks,
    (left, right) =>
      left.expected === 'pass' && right.expected === 'pass' && pairs?.[right.id] === left.id,
    async ({ id, expected }) => {
      signal.throwIfAborted();
      const repair = expectationRepair(task, id, { ...scope, expected });
      if (repair) task.note(repair);
      const check = await task.check(id, signal, { ...scope, expected });
      signal.throwIfAborted();
      return checkFailure(task, scope, check, { id, expected }, correction);
    },
    Boolean,
  );
  return failures.find(Boolean);
}

function requireExit(
  check: CheckResult,
  id: string,
  expected: string,
  correction: CheckRequirement,
): asserts check is CheckResult & { status: number } {
  if (typeof check.status !== 'number') {
    const message = `Operation ${id} reported ${check.status}; expected ${expected}; evidence: ${check.log}`;
    if (typeof correction === 'string') throw new AgentActivityHold(message, [check.log]);
    throw new Error(message);
  }
}

/** Honor explicit applicability only for conditional model gates and optional checks. */
function canSkipCheck(
  capture: Capture,
  scope: CheckScope,
  { id, status }: CheckResult,
  expected: 'pass' | 'fail',
  requirement: CheckRequirement,
) {
  if (
    status !== 'not-applicable' ||
    expected !== 'pass' ||
    requirement === 'required' ||
    requirement === 'preflight'
  )
    return false;
  if (requirement === 'captured-applicability')
    return Boolean(
      capture.inspectVerification(scope.owner, scope.activity).grants.shell.checkScopes?.[id],
    );
  return id !== requirement?.id;
}

/** Read the verification bindings for the active activity. */
export function activityVerificationIDs(capture: Capture, { owner, activity }: CheckScope) {
  return verificationShell(capture, { owner, activity })?.verification ?? [];
}

/** Resolve only the captured verification surface for this activity. */
export function verificationShell(capture: Capture, { owner, activity }: CheckScope) {
  if (capture.components[owner]?.activities[activity])
    return capture.inspectVerification(owner, activity).grants.shell;
}

/** Require the architect-declared passing operations even when the model omits them. */
export function verifyActivity<Activity extends string>(
  task: HostTask,
  scope: StewardScope<Activity>,
  signal: AbortSignal,
  required?: CheckRequirement,
  operations = activityVerificationIDs(task.capture, scope),
) {
  if (!operations.length) return;
  if (!task.worktree) task.planningWorkspace(signal);
  return performChecks(
    task,
    { ...scope, activityVerification: scope.activityVerification ?? { mode: 'completion' } },
    operations.map((id) => ({ id, expected: 'pass' })),
    required,
    signal,
  );
}

/** Use strict Host gate evidence while respecting authored model-check applicability. */
export async function verifyAssignmentActivity(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
  operations?: ReturnType<typeof activityVerificationIDs>,
  amendment = false,
) {
  const host =
    task.capture.components[scope.owner]?.activities[scope.activity]?.executor === 'host';
  const mode = scope.activityVerification?.mode ?? 'completion';
  const policy = amendment ? ('amendment' as const) : undefined;
  const gate = { ...scope, activityVerification: { mode, milestone: milestone.id, policy } };
  const requirement =
    host || amendment
      ? 'required'
      : milestone.intent !== undefined
        ? 'captured-applicability'
        : mode === 'completion'
          ? task.pendingCheck(scope)
          : undefined;
  const failed = await verifyActivity(task, gate, signal, requirement, operations);
  return failed ?? (mode === 'revalidation' ? task.pendingCheck(scope) : undefined);
}

/** Choose an earlier editable position when a read-only activity detects a defect. */
export function repairCheckTarget(capture: Capture, milestone: Milestone, activity: string) {
  const { components } = capture;
  const mappings = components[milestone.owner]?.activities;
  if (milestone.intent === undefined && mappings?.[activity]?.executor !== 'host')
    return activity === 'review' ? 'implementation' : activity;
  const from = milestone.steps.findIndex((step) => step.activity === activity);
  return localRepairTargets(capture, milestone, from).findLast((name) =>
    canEdit(capture, milestone.owner, name),
  );
}

/** Return failed completion evidence to the accountable agent or hold a noninteractive activity. */
export async function requireActivityVerification(
  task: HostTask,
  selection: ActivitySelection,
  signal: AbortSignal,
  onFailure: 'hold' | 'repair' | 'preflight' = 'hold',
) {
  const scope = { owner: selection.component, activity: selection.activity };
  const failure = await verifyActivity(
    task,
    scope,
    signal,
    onFailure === 'preflight' ? 'preflight' : 'required',
  );
  if (!failure) return;
  const reason = failure.prerequisiteReason ?? failure.diagnostic ?? `exit ${failure.status}`;
  const message =
    failure.prerequisiteReason ??
    `Required command ${failure.id} failed (${reason}). Read the check log for the complete findings: ${failure.log}`;
  if (onFailure === 'repair')
    throw new InvalidAgentResponse(message, {
      identity: JSON.stringify([
        scope,
        failure.id,
        reason,
        checkFailureSignature(failure.log, task),
      ]),
    });
  throw new AgentActivityHold(message, [failure.log]);
}

/** Recheck retained obligations or changed inputs, preserving a fresh unchanged caller diagnostic. */
export async function reconcileCheck(
  task: HostTask,
  scope: StewardScope,
  correction: StewardCheckFailure | undefined,
  required: readonly string[],
  signal: AbortSignal,
) {
  const pending = task.pendingCheck(scope);
  if (
    pending &&
    (pending.log === correction?.log || correctionMadeProgress(task.observations(), pending.log))
  ) {
    if (pending.expected === 'pass' && required.includes(pending.id)) return;
    const result = await performChecks(task, scope, [pending], pending, signal);
    if (result) return result;
  }
  return task.pendingCheck(scope);
}

/** Count requested gates in their original order and run the remaining requirements once. */
export async function completionChecks(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  checks: Extract<StewardResult, { kind: 'completed' }>['checks'],
  correction: StewardCheckFailure | undefined,
  signal: AbortSignal,
  amendment?: readonly string[],
) {
  const replay = await replayPredictions(task, milestone, scope.activity, signal);
  if (replay) return replayFailure(task, scope.owner, replay);
  const remaining = new Set(amendment ?? activityVerificationIDs(task.capture, scope));
  const gate = (ids: string[]) =>
    verifyAssignmentActivity(task, milestone, scope, signal, ids, !!amendment);

  for (const check of checks) {
    const failed =
      check.expected === 'pass' && remaining.delete(check.id)
        ? await gate([check.id])
        : await performChecks(task, scope, [check], correction, signal);
    if (failed) return failed;
  }
  const pending = [...remaining];
  return (
    (await reconcileCheck(task, scope, correction, pending, signal)) ??
    (await gate(pending)) ??
    task.pendingCheck(scope)
  );
}

function replayFailure(task: HostTask, owner: string, replay: CheckResult) {
  const requirement = { id: replay.id, expected: 'fail' } as const;
  return checkFailure(task, { owner, activity: 'testing' }, replay, requirement, 'required');
}

function checkFailure<Activity extends string>(
  task: HostTask,
  scope: StewardScope<Activity>,
  check: CheckResult,
  { id, expected }: Pick<StewardCheckFailure, 'id' | 'expected'>,
  correction: CheckRequirement,
) {
  if (canSkipCheck(task.capture, scope, check, expected, correction)) return;
  requireExit(check, id, expected, correction);
  if (correction === 'preflight' && !check.prerequisite) return;
  if (!verifiedCheck(check, expected))
    return {
      id,
      expected,
      status: check.status,
      log: check.log,
      activity: scope.activity,
      ...failureDetails(check),
    };
}
