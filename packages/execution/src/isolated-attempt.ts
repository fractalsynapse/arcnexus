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
  if (
    history.some(
      (e) =>
        e.milestoneTiming?.phase === 'trial' && e.milestoneTiming.priorDeadline === priorDeadline,
    )
  )
    return;
  const last = history.findLast((e) => e.milestoneTiming)?.milestoneTiming;
  if (
    last?.phase !== 'expired' ||
    last.deadline !== priorDeadline ||
    last.node !== node ||
    history.findLast((e) => e.outcome)?.outcome?.kind !== 'failed'
  )
    throw Error('Unmatched isolated expiry');
  verifyHeads(task, history, proof);
  const evidence = task.store('isolated-attempt.json', JSON.stringify(proof));
  return { node, startedAt, priorDeadline, evidence };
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
