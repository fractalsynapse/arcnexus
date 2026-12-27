import { inapplicableAssignment } from './postgresql.js';
import { retainedTesting } from './testing-rewind.js';
import type { StewardScope } from './steward-check.js';
import { isDeepStrictEqual } from 'node:util';
import type { Capture } from '../../architecture/src/index.js';
import type { Feedback, Milestone, Plan, StewardCheckFailure } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import type { ObligationFact } from './obligation.js';
import { completeInputs } from './command-checks.js';
import { replayGroups } from './sequence-replay.js';

type Fact = ObligationFact & {
  contributionNode?: string;
  contributionBranch?: string;
  contributionCheckpoint?: { head: string };
  regressionBaseline?: { milestone: string };
  regressionReplay?: { base: string; head: string; regression: unknown };
  repair?: { milestone: string; activity: string; evidence: string[] };
  outcome?: { kind: string; reason?: string };
};

/** A Director investigating an escalation sees the same live obligations as its caller. */
export function escalationReplay(task: HostTask, plan?: Plan, finding?: Feedback) {
  if (finding?.kind !== 'escalation' || finding.activity !== 'testing') return;
  const node = plan?.milestones.find((n) => n.id === finding.requester);
  if (!node) return;
  return { replayStatus: assignmentReplay(task, node, task.capture) };
}

/** Resolve by milestone identity even when a different node is currently running. */
export function assignmentReplay(task: HostTask, node: Milestone, capture: Capture) {
  const activityVerification = { mode: 'completion' as const, milestone: node.id };
  const scope = { owner: node.owner, activity: 'testing', activityVerification };
  return replayStatus(task, node, capture, task.pendingCheck(scope, undefined, capture));
}

export function testingContext(
  task: HostTask,
  node: Milestone,
  scope: StewardScope,
  pending?: StewardCheckFailure,
) {
  if (scope.activity !== 'testing') return;
  return {
    retainedTesting: retainedTesting(task, scope),
    replayStatus: replayStatus(task, node, task.capture, pending),
  };
}

/** Keep a failed overlay visible without requiring that failure on a corrected candidate. */
function replayStatus(
  task: HostTask,
  node: Milestone,
  capture: Capture,
  pending?: StewardCheckFailure,
) {
  const { id, owner } = node;
  const after = capture.components[owner]?.activityFlow?.verification?.after;
  if (!after) return;
  const overlay = failedOverlay(task, id, owner);
  if (!overlay) return;
  const { events, at, failed, groups, latest } = overlay;

  const retired = !pending
    ? retiredInvocation(events, at, node, capture.source.revision)
    : undefined;
  return {
    milestone: id,
    owner,
    after,
    base: failed.base,
    failedReplay: failed.log,
    candidateObligation: pending ?? null,
    unresolvedRefusal: !retired && latest?.status === null ? latest.log : undefined,
    retired,
    predictions: groups.map(({ command, regression }) => ({ command, regression })),
    next: nextAction(!retired && latest?.status === null, pending),
  };
}

function nextAction(unavailable: boolean, pending?: StewardCheckFailure) {
  if (pending) return 'Resolve the current candidate obligation.';
  if (unavailable) return 'Reconcile the current unavailable check. No recovery was established.';
  return 'Address the failed test overlay if still necessary, then complete Testing with checks: []. The Host replays the recorded predictions on the original baseline after self-review. Do not seek a failing candidate or repeat a retired request. Candidate checks must still pass.';
}

function failedOverlay(task: HostTask, id: string, owner: string) {
  const events = task.observations<Fact>();
  const at = events.findLastIndex(
    (e) => e.regressionReplay?.milestone === id || e.regressionBaseline?.milestone === id,
  );
  const failed = events[at]?.regressionReplay;
  if (!failed || failed.matched !== false || failed.owner !== owner) return;
  const groups = replayGroups(task, id, owner);
  if (
    !groups.some(
      (p) =>
        p.base === failed.base &&
        p.command === failed.command &&
        isDeepStrictEqual(p.regression, failed.regression),
    )
  )
    return;
  const latest = events
    .slice(at + 1)
    .findLast(
      (e) => e.obligation?.assignment === id && e.scope?.activity === 'testing' && e.check,
    )?.check;
  return { events, at, failed, groups, latest };
}

/** Require a failed replay, its own rewind and a subsequent candidate refusal on the repaired head. */
function retiredInvocation(events: Fact[], at: number, node: Milestone, authority: string) {
  const failed = events[at]!.regressionReplay!;
  const branch = events[at]!.contributionBranch;
  if (!branch) return;
  const tail = events
    .slice(at + 1)
    .filter((e) => e.contributionNode === node.id || e.repair?.milestone === node.id);
  const rewind = tail.findLastIndex(
    (e) => e.repair?.activity === 'testing' && e.repair.evidence.includes(failed.log),
  );
  const edit = tail.findLastIndex((e) => e.contributionCheckpoint);
  const head = tail[edit]?.contributionCheckpoint?.head;
  if (
    rewind < 0 ||
    edit <= rewind ||
    !head ||
    head === failed.head ||
    tail[edit]?.contributionBranch !== branch
  )
    return;
  const records = tail.slice(edit + 1);
  return refusedAttempt(records, events, failed, node, { head, branch, authority });
}

type Replay = NonNullable<Fact['regressionReplay']>;
type Checkpoint = { head: string; branch: string; authority: string };

function refusedAttempt(
  records: Fact[],
  events: Fact[],
  failed: Replay,
  node: Milestone,
  checkpoint: Checkpoint,
) {
  const { branch, authority } = checkpoint;
  const fact = records.findLast((e) => e.check);
  if (!fact || !matchesAttempt(fact, failed, node, checkpoint)) return;
  const log = fact.check!.log;
  const stopped = events.slice(events.indexOf(fact) + 1).find((e) => e.outcome)?.outcome;
  if (stopped?.kind !== 'failed' || !stopped.reason?.endsWith(log)) return;
  const diagnostic = refusedDuplicate(
    records.slice(0, records.indexOf(fact)),
    branch,
    failed,
    authority,
  );
  if (diagnostic)
    return {
      ...checkpoint,
      diagnostic,
      log,
      disposition:
        'Refused candidate invocation only. No verification credit. Baseline replay remains mandatory.',
    };
}

function matchesAttempt(
  fact: Fact,
  failed: Replay,
  node: Milestone,
  { branch, authority }: Checkpoint,
) {
  const expectedScope = {
    owner: node.owner,
    activity: 'testing',
    expected: 'fail',
    regression: failed.regression,
  };
  const check = fact.check;
  return (
    check?.status === null &&
    check.diagnostic === inapplicableAssignment &&
    !!check.log &&
    check.id === failed.command &&
    !fact.checkOrigin &&
    !fact.activityVerification &&
    fact.contributionBranch === branch &&
    fact.obligation?.authority === authority &&
    fact.obligation.assignment === node.id &&
    isDeepStrictEqual(
      fact.obligation.criteria,
      node.criteria.map((c) => c.id),
    ) &&
    isDeepStrictEqual(fact.scope, expectedScope)
  );
}

/** A null status alone cannot distinguish an obsolete redispatch from a live provider incident. */
function refusedDuplicate(events: Fact[], branch: string, failed: Replay, authority: string) {
  const attempts = events.filter((e) => e.command?.command === failed.command);
  const prior = attempts.at(-2);
  const last = attempts.at(-1);
  const pass = prior?.command;
  const refusal = last?.command;
  if (
    prior?.contributionBranch === branch &&
    last?.contributionBranch === branch &&
    pass?.diagnosticOnly &&
    pass.status === 0 &&
    !pass.diagnostic &&
    refusal?.status === null &&
    !refusal.diagnosticOnly &&
    isDeepStrictEqual(refusal.expected, failed.regression) &&
    pass.inputs?.postgresql?.check.command === failed.command &&
    completeInputs(pass.inputs) &&
    pass.inputs.authority === authority &&
    isDeepStrictEqual(pass.inputs, refusal.inputs)
  )
    return pass.log;
}
