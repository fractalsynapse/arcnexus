import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Feedback, Milestone, StewardCheckFailure } from '../../direction/src/index.js';
import { checkMatches, type CheckResult, type CheckScope } from './check.js';
import { AgentActivityHold, InvalidAgentResponse } from '../../agent/src/index.js';
import { operationID, type ActivitySelection, type Capture } from '../../architecture/src/index.js';
import { localRepairTargets } from '../../workflow/src/index.js';
import type { HostTask } from './index.js';
import { establishedTestingRed } from './testing-red.js';
import type { Clarification } from './clarifications.js';
import type { ResearchResult } from './research.js';

export type StewardScope<Activity extends string = StewardCheckFailure['activity']> =
  CheckScope<Activity>;

type VerificationMode = 'required' | 'captured-applicability' | 'preflight';
type CheckRequirement = { id: string } | VerificationMode | undefined;

type CheckFailure<Activity extends string> = Omit<StewardCheckFailure, 'activity'> & {
  activity: Activity;
};

interface CheckEvent {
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
) {
  const pending = new Map<string, CheckFailure<Activity>>();
  for (const event of events as readonly CheckEvent[]) {
    const feedback = event.feedback;
    if (
      feedback?.kind === 'supplier' &&
      feedback.owner === scope.owner &&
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
  const expected = pending.get(check.id)?.expected ?? observed.expected;
  if (!expected) return;
  pending.delete(check.id);
  if (check.prerequisite || check.diagnostic || (check.status === 0) !== (expected === 'pass'))
    pending.set(check.id, {
      activity: scope.activity,
      id: check.id,
      expected,
      status: check.status,
      log: check.log,
      ...(check.diagnostic ? { diagnostic: check.diagnostic } : {}),
    });
}

/** Compare actual failure diagnostics while ignoring TAP numbering and transient process paths. */
export function checkFailureSignature(log: string) {
  const text = readFileSync(log, 'utf8');
  const lines = text
    .split('\n')
    .filter((line) => /(?:^not ok \d+ - |error TS\d+:|^\s*(?:error:|Error:|FAIL\b))/.test(line));
  const details = text.match(/^ {2}error:[^\n]*(?:\n(?: {4}.*|[ \t]*))*/gm) ?? [];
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
export function repairCheckExpectation(task: HostTask, id: string, scope: StewardScope<string>) {
  const pending = pendingStewardCheck(task.observations(), scope, id);
  if (!pending || pending.expected === scope.expected) return;
  const redLog =
    scope.expected === 'fail' && scope.activity === 'testing'
      ? establishedTestingRed(
          task,
          { ...scope, activity: 'testing' },
          { ...pending, activity: 'testing' },
        )
      : undefined;
  const unexpectedPass =
    scope.expected === 'pass' && pending.expected === 'fail' && pending.status === 0;
  if (!unexpectedPass && !redLog)
    throw new Error(`Cannot change the required recheck for ${id}: expected ${pending.expected}`);
  task.note({
    checkExpectationRepair: {
      scope,
      id,
      log: pending.log,
      expected: scope.expected,
      ...(redLog ? { redLog } : {}),
    },
  });
}

/** Run the requested checks and stop at the first unexpected result. */
export async function performChecks<Activity extends string>(
  task: HostTask,
  scope: StewardScope<Activity>,
  checks: readonly { id: string; expected: 'pass' | 'fail' }[],
  correction: CheckRequirement,
  signal: AbortSignal,
): Promise<CheckFailure<Activity> | undefined> {
  for (const { id, expected } of checks) {
    const check = await task.check(id, signal, { ...scope, expected });
    signal.throwIfAborted();
    if (canSkipCheck(task.capture, check, expected, correction)) continue;
    requireCheckExecution(check, expected, correction);
    if (correction === 'preflight' && !check.prerequisite) continue;
    if (!checkMatches(check, expected))
      return {
        id,
        expected,
        status: check.status,
        log: check.log,
        activity: scope.activity,
        ...(check.diagnostic ? { diagnostic: check.diagnostic } : {}),
      };
  }
}

function requireCheckExecution(
  check: CheckResult,
  expected: 'pass' | 'fail',
  correction: CheckRequirement,
): asserts check is CheckResult & { status: number } {
  if (typeof correction === 'string' && (check.prerequisite || typeof check.status !== 'number'))
    throw new AgentActivityHold(
      check.reason ??
        `Operation ${check.id} reported ${check.status}; expected ${expected}; evidence: ${check.log}`,
      [check.log],
    );
  if (typeof check.status !== 'number')
    throw new Error(
      `Operation ${check.id} reported ${check.status}; expected ${expected}; evidence: ${check.log}`,
    );
}

/** Honor explicit applicability only for conditional model gates and optional checks. */
function canSkipCheck(
  capture: Capture,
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
    return Boolean(capture.operations[id]?.applicability);
  return id !== requirement?.id;
}

/** Read the verification bindings for the active activity. */
export function activityVerificationIDs(capture: Capture, { owner, activity }: CheckScope) {
  return capture.components[owner]?.activities[activity]?.verification ?? [];
}

/** Require the architect-declared passing operations even when the model omits them. */
export function verifyActivity<Activity extends string>(
  task: HostTask,
  scope: StewardScope<Activity>,
  signal: AbortSignal,
  required?: VerificationMode,
) {
  const operations = activityVerificationIDs(task.capture, scope);
  if (!operations.length) return;
  if (!task.worktree) task.planningWorkspace(signal);
  return performChecks(
    task,
    scope,
    operations.map((id) => ({ id, expected: 'pass' })),
    required,
    signal,
  );
}

/** Use strict Host gate evidence while respecting authored model-check applicability. */
export function verifyAssignmentActivity(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  signal: AbortSignal,
) {
  const host =
    task.capture.components[scope.owner]?.activities[scope.activity]?.executor === 'host';
  if (host) return verifyActivity(task, scope, signal, 'required');
  const requirement = milestone.intent === undefined ? undefined : 'captured-applicability';
  return verifyActivity(task, scope, signal, requirement);
}

/** Choose an earlier editable position when a read-only activity detects a defect. */
export function repairCheckTarget(capture: Capture, milestone: Milestone, activity: string) {
  const { components, operations } = capture;
  const mappings = components[milestone.owner]?.activities;
  if (milestone.intent === undefined && mappings?.[activity]?.executor !== 'host')
    return activity === 'review' ? 'implementation' : activity;
  const from = milestone.steps.findIndex((step) => step.activity === activity);
  return localRepairTargets(capture, milestone, from).findLast((name) =>
    mappings?.[name]?.operations.some(
      (binding) => operations[operationID(binding)]?.tool === 'edit',
    ),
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
  const reason = failure.diagnostic ?? `exit ${failure.status}`;
  const message = `Required operation ${failure.id} failed (${reason}). Read the check log for the complete findings: ${failure.log}`;
  if (onFailure === 'repair')
    throw new InvalidAgentResponse(message, {
      identity: JSON.stringify([scope, failure.id, reason, checkFailureSignature(failure.log)]),
    });
  throw new AgentActivityHold(message, [failure.log]);
}
