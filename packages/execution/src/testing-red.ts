import { assignedNode } from './milestone-workspace.js';
import { predictionRepair } from './prediction-repair.js';
import type { ArchitectureAdoption } from './landed-authority.js';
import { isDeepStrictEqual } from 'node:util';
import { researchDirectory, type Capture } from '../../architecture/src/index.js';
import type { ObservedEdit } from './edits.js';
import type { Plan, StewardCheckFailure } from '../../direction/src/index.js';
import { unconfirmedPrediction, verifiedCheck, type CheckResult } from './check.js';
import type { HostTask } from './index.js';
import { checkFailureSignature, type StewardScope } from './steward-check.js';

export interface TestingEvent {
  architectureAdoption?: ArchitectureAdoption;
  architectureDecision?: { id: string; action: string; receipt: string };
  plan?: Plan;
  position?: { completed: number };
  baseRevision?: string;
  check?: CheckResult;
  checkOrigin?: StewardScope['checkOrigin'];
  scope?: StewardScope;
}

/** Recover the prediction alone. Host completion must still validate the actual observation. */
export function completionScope(task: HostTask, id: string, scope?: StewardScope<string>) {
  if (
    scope?.activity !== 'testing' ||
    scope.expected !== 'fail' ||
    scope.checkOrigin ||
    scope.regression
  )
    return scope;
  const repair = predictionRepair(task, id, scope);
  if (repair) return { ...scope, regression: repair.regression };
  const { owner } = scope;
  const events = task.observations<TestingEvent>();
  const index = events.findLastIndex(
    ({ checkOrigin, check, scope }) =>
      checkOrigin === 'tool' &&
      check?.id === id &&
      scope?.owner === owner &&
      scope.activity === 'testing',
  );
  const prior = events[index];
  if (!prior?.check || prior.scope?.expected !== 'fail' || !verifiedCheck(prior.check, 'fail'))
    return scope;
  const boundary = testingBoundary(events, owner);
  if (boundary && boundary === testingBoundary(events.slice(0, index), owner))
    return { ...scope, regression: prior.check.regression };
  return scope;
}

type Pending = Pick<StewardCheckFailure, 'expected' | 'id' | 'log' | 'status'>;

/** Retire only the unsuccessful optional route. Neither command receives Implementation credit. */
export function correctedRoute(
  capture: Capture,
  events: readonly TestingEvent[],
  owner: string,
  pending: Pending,
) {
  if (pending.expected !== 'fail' || !capture.components[owner]?.activities.implementation)
    return false;
  const at = events.findLastIndex((e) => e.check?.log === pending.log);
  const failed = events[at];
  const prediction = failed?.scope?.regression;
  if (!prediction || prediction.status !== pending.status) return false;
  const boundary = testingBoundary(events, owner);
  if (!boundary || boundary !== testingBoundary(events.slice(0, at), owner)) return false;
  const revision = capture.source.revision;
  const route = requiredRoutes(capture, owner, failed?.check?.inputs?.authority === revision);
  if (failed?.check?.diagnostic !== unconfirmedPrediction || !route(failed)) return false;
  const after = approvalBoundary(events, at, revision);
  return events.some(
    (e, i) =>
      i > after &&
      e.check?.inputs?.authority === revision &&
      route(e) &&
      e.check &&
      e.check.id !== pending.id &&
      verifiedCheck(e.check, 'fail') &&
      isDeepStrictEqual(prediction, e.check.regression) &&
      boundary === testingBoundary(events.slice(0, i), owner),
  );
}

/**
 * An old failure can be retired, never credited. Require an explicit decision
 * linked to the direct adoption before accepting a replacement observation.
 */
function approvalBoundary(events: readonly TestingEvent[], at: number, revision: string) {
  const before = events[at]?.check?.inputs?.authority;
  if (before === revision) return at;
  const index = events.findLastIndex((event) => event.architectureAdoption);
  const adoption = events[index]?.architectureAdoption;
  if (!adoption?.receipt || adoption.before !== before || adoption.revision !== revision)
    return events.length;
  const decision = events
    .slice(at + 1, index)
    .findLast((event) => event.architectureDecision?.id === adoption.id)?.architectureDecision;
  return decision?.action === 'approve' && decision.receipt === adoption.receipt
    ? index
    : events.length;
}

export function predictionRoutes(capture: Capture, owner: string) {
  const terminal = capture.components[owner]?.activityFlow?.verification?.after ?? 'implementation';
  const testing = capture.inspectVerification(owner, 'testing').grants.shell;
  const required = capture.inspectVerification(owner, terminal).grants.shell.verification;
  return {
    testing,
    matches: (id: string) => testing.optionalChecks?.includes(id) && required.includes(id),
  };
}

/** A prediction must use the same route required to pass at the sequence boundary. */
function requiredRoutes(capture: Capture, owner: string, unchanged: boolean) {
  const { testing, matches } = predictionRoutes(capture, owner);
  return (e: TestingEvent) =>
    e.checkOrigin === 'tool' &&
    e.scope?.owner === owner &&
    e.scope.activity === 'testing' &&
    e.scope.expected === 'fail' &&
    !!e.check?.inputs?.authority &&
    matches(e.check.id) &&
    (!unchanged || testing.supervisedChecks?.includes(e.check.id));
}

/** Recognize established Testing red without treating a new defect as a satisfied negative test. */
export function establishedTestingRed(
  task: HostTask,
  scope: StewardScope<string>,
  pending: Pick<StewardCheckFailure, 'status' | 'log'>,
) {
  if (scope.activity !== 'testing' || pending.status <= 0) return;
  const events = task.observations<TestingEvent>();
  const index = events.findLastIndex(({ check }) => check?.log === pending.log);
  const current = events[index]?.check;
  if (!current || current.prerequisite || current.diagnostic) return;
  const boundary = testingBoundary(events.slice(0, index), scope.owner);
  if (!boundary || boundary !== testingBoundary(events, scope.owner)) return;
  for (let at = index - 1; at >= 0; at--) {
    const event = events[at]!;
    if (!matchingCommand(event, current, scope.owner)) continue;
    if (testingBoundary(events.slice(0, at), scope.owner) !== boundary) continue;
    try {
      if (
        checkFailureSignature(event.check!.log, task) === checkFailureSignature(current.log, task)
      )
        return event.check!.log;
    } catch {
      // Missing immutable evidence cannot authorize a classification change.
    }
  }
}

/** Match the actual command and failing exit, excluding dependency setup and other callers. */
function matchingCommand(event: TestingEvent, current: CheckResult, owner: string) {
  const { check, scope } = event;
  return (
    check &&
    verifiedCheck(check, 'fail') &&
    scope?.owner === owner &&
    scope.activity === 'testing' &&
    scope.expected === 'fail' &&
    check.id === current.id &&
    check.status === current.status &&
    check.command === current.command &&
    JSON.stringify(check.args) === JSON.stringify(current.args)
  );
}

/** Bind observations to accepted identity, acceptance and captured authority, ignoring cursor rewinds. */
export function testingBoundary(events: readonly TestingEvent[], owner: string) {
  const plan = events.findLast(({ plan }) => plan)?.plan;
  const position = events.findLast(({ position }) => position)?.position;
  const milestone = assignedNode(plan, position?.completed);
  const base = events.findLast(({ baseRevision }) => baseRevision)?.baseRevision;
  if (!milestone || milestone.owner !== owner || !base) return;
  return JSON.stringify([base, milestone.id, milestone.owner, milestone.criteria]);
}

/** Identify owner test paths consistently for both authoring and historical evidence. */
export function testingFile(capture: Capture, owner: string, path: string) {
  return capture.components[owner]?.owns.some((root) =>
    path.startsWith((root === 'tests' ? root : root + '/tests') + '/'),
  );
}

/** Refuse product edits during separate Testing, including reapplication after an exact rollback. */
export function assertTestingScope(task: HostTask, owner: string, edits?: readonly ObservedEdit[]) {
  const component = task.capture.components[owner];
  if (!component?.activities.implementation) return;
  const archive = researchDirectory(task.capture, owner) + '/';
  const product = (path: string) =>
    !path.startsWith(archive) && !testingFile(task.capture, owner, path);
  if (edits?.every((e) => !product(e.path))) return;
  const pending = prematureChanges(task, owner, product);
  if (!edits && pending.size)
    throw Error(
      'Before predicting a regression restore the original production files changed during Testing: ' +
        [...pending.keys()].join(', '),
    );
  for (const { path, before, after } of edits ?? []) {
    if (!product(path)) continue;
    const prior = pending.get(path);
    if (prior && prior.before === after && prior.after === before) continue;
    throw Error(
      'Testing may edit only owned tests and fixtures under tests/ and research archives. Leave production changes to Implementation. To undo a premature Testing edit restore its exact preimage: ' +
        path,
    );
  }
}

/** Match each production file to its first preimage in the current activity. */
function prematureChanges(task: HostTask, owner: string, product: (path: string) => boolean) {
  const pending = new Map<string, ObservedEdit>();
  const events = task.observations<{
    position?: unknown;
    owner?: string;
    activity?: string;
    edits?: ObservedEdit[];
  }>();
  for (const event of events.slice(events.findLastIndex((e) => e.position) + 1)) {
    if (event.owner !== owner || event.activity !== 'testing') continue;
    for (const edit of event.edits ?? []) {
      if (!product(edit.path)) continue;
      const first = pending.get(edit.path) ?? edit;
      if (first.before === edit.after) pending.delete(edit.path);
      else pending.set(edit.path, { ...edit, before: first.before });
    }
  }
  return pending;
}
