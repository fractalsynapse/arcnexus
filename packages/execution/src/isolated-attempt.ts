import { Architecture } from '../../architecture/src/index.js';
import { assignmentReplay } from './replay-status.js';
import { predictionRoutes } from './testing-red.js';
import { isolatedAttemptSchema, type IsolatedAttempt } from '../../foundation/src/runtime-image.js';
import { git } from './git.js';
import type { HostTask } from './index.js';

interface Recorded {
  milestoneTiming?: { phase: string; node?: string; deadline?: number; priorDeadline?: number };
  contributionNode?: string;
  contributionBranch?: string;
  contributionCheckpoint?: { head: string };
  contributionConfirmed?: string;
  dependencyApplied?: string;
  gitWorkCheckpoint?: { branch: string; head: string };
  confirmed?: string;
  outcome?: { kind: string };
}

/** Bind the operator's isolated trial to both retained branches before preparing any workspace. */
export function authorizedTrial(task: HostTask, assignment: IsolatedAttempt) {
  const proof = isolatedAttemptSchema.parse(assignment);
  const { node, receipt, execution, priorDeadline, startedAt } = proof;
  if (
    !task.config.localExploration ||
    task.parent ||
    receipt !== task.journal.stagingReceipt ||
    execution !== task.taskID
  )
    throw Error('Foreign isolated trial');
  const history = task.observations<Recorded>();
  const trials = history.filter((e) => e.milestoneTiming?.phase === 'trial');
  if (trials.some((e) => e.milestoneTiming?.priorDeadline === priorDeadline)) return;
  const last = history.findLast((e) => e.milestoneTiming)?.milestoneTiming;
  if (
    last?.phase !== 'expired' ||
    last.deadline !== priorDeadline ||
    last.node !== node ||
    history.findLast((e) => e.outcome)?.outcome?.kind !== 'failed'
  )
    throw Error('Unmatched isolated expiry');
  verifyHeads(task, history, proof);
  const probe = proof.returnToTesting && stoppedReplay(task, proof, proof.returnToTesting);
  const evidence = task.store('isolated-attempt.json', JSON.stringify(proof));
  return { node, startedAt, priorDeadline, evidence, probe };
}

function verifyHeads(task: HostTask, history: readonly Recorded[], proof: IsolatedAttempt) {
  const { node, head, taskHead } = proof;
  const root = task.config.capture.source.root;
  const sent = history.findLast((e) => e.gitWorkCheckpoint)?.gitWorkCheckpoint;
  const index = history.findLastIndex(
    (e) => e.contributionNode === node && e.contributionCheckpoint,
  );
  const change = history[index];
  const verified = history
    .slice(index + 1)
    .some(
      (e) =>
        e.contributionNode === node &&
        e.contributionBranch === change?.contributionBranch &&
        (e.contributionConfirmed === head || e.dependencyApplied === head),
    );
  if (
    !sent ||
    sent.head !== taskHead ||
    history.findLast((e) => e.confirmed)?.confirmed !== taskHead ||
    !change?.contributionBranch ||
    change.contributionCheckpoint?.head !== head ||
    !verified ||
    git(root, 'rev-parse', 'refs/heads/' + sent.branch) !== taskHead ||
    git(root, 'rev-parse', 'refs/heads/' + change.contributionBranch) !== head
  )
    throw Error('Isolated trial checkpoint changed');
}

/** Resolve the last committed adoption before the workspace installs its authority. */
export function retainedCapture(task: HostTask) {
  const revision = task
    .observations<{ architectureAdoption?: { revision: string } }>()
    .findLast((e) => e.architectureAdoption)?.architectureAdoption?.revision;
  return revision && revision !== task.capture.source.revision
    ? new Architecture().capture(task.config.capture.source.root, revision)
    : task.capture;
}

type ReturnRequest = NonNullable<IsolatedAttempt['returnToTesting']>;

/** An explicit disposition applies to one unanswered escalation, never a later retry at that cursor. */
function caller(task: HostTask, proof: IsolatedAttempt, request: ReturnRequest) {
  const history = task.history();
  const activations = history.filter((e) => 'activation' in e);
  const last = activations.at(-1);
  const activation = last?.activation;
  const node = history
    .findLast((e) => 'plan' in e)
    ?.plan.milestones.find((n) => n.id === proof.node);
  const cursor = history.findLast((e) => 'position' in e)?.position;
  const { ordinal, question } = request;
  if (
    !last ||
    !activation ||
    !node ||
    activation.milestone !== node.id ||
    activation.owner !== node.owner ||
    activation.step !== 'testing' ||
    node.steps[activation.index]?.activity !== activation.step ||
    activation.outcome.kind !== 'escalation' ||
    activation.outcome.question !== question ||
    ordinal !== activations.length ||
    cursor?.activities[node.id] !== activation.index ||
    cursor.accepted?.includes(node.id)
  )
    throw Error('Unmatched Testing escalation');
  return { node, activation, tail: history.slice(history.indexOf(last) + 1) };
}

function stoppedReplay(task: HostTask, proof: IsolatedAttempt, request: ReturnRequest) {
  const { node, activation, tail } = caller(task, proof, request);
  const { ordinal, authority, log } = request;
  const capture = retainedCapture(task);
  const status = assignmentReplay(task, node, capture);
  const held = status?.retired;
  if (
    !held ||
    held.log !== log ||
    held.authority !== authority ||
    held.head !== proof.head ||
    !status.predictions.every((p) => predictionRoutes(capture, node.owner).matches(p.command)) ||
    !unanswered(tail, proof, request)
  )
    throw Error('Unverified Testing recovery');
  return { ordinal, activation, log, deferredReplay: { head: proof.head, authority } };
}

const decisions = [
  'clarification',
  'escalationQuestion',
  'position',
  'plan',
  'researchResult',
  'verdict',
  'candidateCheckFailure',
  'architectureAdoption',
];

/** Never displace a later decision, unrelated investigation or active approval gate. */
function unanswered(
  events: ReturnType<HostTask['history']>,
  proof: IsolatedAttempt,
  request: ReturnRequest,
) {
  const feedback = events.filter((e) => 'feedback' in e);
  const finding = feedback[0]?.feedback;
  if (
    feedback.length !== 1 ||
    finding?.kind !== 'escalation' ||
    finding.requester !== proof.node ||
    finding.activity !== 'testing' ||
    finding.question !== request.question
  )
    return false;
  if (events.some((e) => decisions.some((k) => k in e))) return false;
  const research = events.flatMap((e) =>
    'researchRequest' in e ? [e.researchRequest as { id: string }] : [],
  );
  return request.research
    ? research.length === 1 && research[0]?.id === request.research
    : !research.length;
}

type Timing = Extract<
  import('../../workflow/src/index.js').TaskEvent,
  { milestoneTiming: unknown }
>['milestoneTiming'];

/** Bind the interrupted research request to the immutable operator decision for this receipt. */
export function returnedResearch(task: HostTask, clock: Timing) {
  const probe = clock.probe;
  if (clock.phase !== 'trial' || !probe?.deferredReplay || !clock.evidence) return;
  const bytes = task.journal.readArtifact(clock.evidence);
  if (!bytes) throw Error('Missing isolated recovery proof');
  const proof = isolatedAttemptSchema.parse(JSON.parse(bytes.toString('utf8')));
  const request = proof.returnToTesting;
  const { outcome, milestone } = probe.activation;
  if (
    !request ||
    proof.receipt !== task.journal.stagingReceipt ||
    proof.execution !== task.taskID ||
    proof.node !== milestone ||
    clock.node !== milestone ||
    clock.startedAt !== proof.startedAt ||
    clock.priorDeadline !== proof.priorDeadline ||
    proof.head !== probe.deferredReplay.head ||
    request.authority !== probe.deferredReplay.authority ||
    request.ordinal !== probe.ordinal ||
    request.log !== probe.log ||
    outcome.kind !== 'escalation' ||
    request.question !== outcome.question
  )
    throw Error('Changed isolated recovery proof');
  return request.research;
}
