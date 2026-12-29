import { checkoutHistory, matchesCheckedDocument } from './checkpoint.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Milestone } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import { requiresArchitectureApproval, type ObservedEdit } from './edits.js';
import { contributionStatus, git, gitChangedPaths } from './git.js';

/** An invalid submitted decision needs a corrected answer, while infrastructure failures are retryable. */
export class InvalidDisposition extends Error {}

export const evidenceOnly = z.strictObject({
  nonBehavioralDocuments: z.array(z.string().min(1)).optional(),
  source: z.string().trim().min(1),
  base: z.string().regex(/^[a-f0-9]{40}$/),
  criteria: z.array(z.strictObject({ id: z.string(), description: z.string() })).nonempty(),
});

export interface Observation {
  milestone: string;
  owner: string;
  step: string;
  evidence: string;
  observations: string;
  authority: string;
  head: string;
  evidenceOnly?: z.output<typeof evidenceOnly>;
}
export interface RecordEntry {
  activation?: import('../../workflow/src/index.js').ActivityCheckpoint;
  recoveredAnswer?: Extract<
    import('../../workflow/src/index.js').TaskEvent,
    { recoveredAnswer: unknown }
  >['recoveredAnswer'];
  position?: unknown;
  repair?: { milestone: string };
  milestoneTiming?: { phase: string; node?: string; evidence?: string };
  operatorObservation?: Observation;
  contributionWorkspace?: import('./milestone-workspace.js').ContributionWorkspace['binding'];
  contributionNode?: string;
  owner?: string;
  activity?: string;
  edits?: ObservedEdit[];
}

/** Only the operator can bind an already retained observation to unchanged acceptance. */
export function confirmEvidence(
  task: HostTask,
  node: Milestone,
  branch: string,
  answer: Observation,
) {
  const proof = answer.evidenceOnly;
  if (!proof) return;
  const events = task.observations<RecordEntry>();
  const original = committedObservation(events, node.id, proof.source);
  if (
    !original ||
    original.evidence === answer.evidence ||
    original.milestone !== node.id ||
    original.owner !== node.owner ||
    original.authority !== answer.authority ||
    original.head !== answer.head ||
    original.observations !== answer.observations ||
    !task.evidence.includes(proof.source) ||
    !isDeepStrictEqual(proof.criteria, node.criteria)
  )
    throw new InvalidDisposition('Missing or stale evidence-only authorization');
  const edits = documentation(events, node, branch, proof.base);
  verifyBranch(task, branch, proof, answer.head, edits);
}

function documentation(
  events: readonly RecordEntry[],
  node: Milestone,
  branch: string,
  base: string,
) {
  const binding = events.findLast(
    (e) => e.contributionWorkspace?.id === node.id,
  )?.contributionWorkspace;
  if (binding?.branch !== branch || binding.owner !== node.owner || binding.base !== base)
    throw new InvalidDisposition('Changed contribution workspace');
  return events
    .filter(
      (e) =>
        e.contributionNode === node.id && e.owner === node.owner && e.activity === 'documentation',
    )
    .flatMap((e) => e.edits ?? []);
}

function entry(root: string, head: string, path: string) {
  return git(root, '--literal-pathspecs', 'ls-tree', head, '--', path).split(/\s+/);
}

/** Only checked, non-executable documentation may predate the frozen contribution. */
function verifyBranch(
  task: HostTask,
  branch: string,
  proof: z.output<typeof evidenceOnly>,
  head: string,
  edits: ObservedEdit[],
) {
  const { base, nonBehavioralDocuments } = proof;
  const root = task.config.capture.source.root;
  if (
    git(root, 'rev-parse', 'refs/heads/' + branch) !== head ||
    git(root, 'merge-base', base, head) !== base
  )
    throw new InvalidDisposition('Evidence-only branch changed');
  for (const path of gitChangedPaths(root, base, head)) {
    const edit = edits.findLast((e) => e.path === path);
    const [mode, , blob] = entry(root, head, path);
    if (
      !edit ||
      !nonBehavioralDocuments?.includes(path) ||
      !path.endsWith('.md') ||
      requiresArchitectureApproval(task.capture, path) ||
      !['', '100644'].includes(entry(root, base, path)[0] ?? '') ||
      mode !== '100644' ||
      !blob ||
      !matchesCheckedDocument(task, branch, edit, blob)
    )
      throw new InvalidDisposition('Evidence-only completion requires unchanged behavior: ' + path);
  }
}

/** A prior clock can be reconciled only for the same retained escalation occurrence. */
function recovered(events: readonly RecordEntry[], index: number, id: string) {
  const proof = events[index]?.recoveredAnswer;
  if (!proof || proof.activation.milestone !== id || proof.activation.outcome.kind !== 'escalation')
    return;
  const earlier = events.slice(0, index);
  const calls = earlier.filter((e) => e.activation);
  if (
    calls.length !== proof.ordinal ||
    !isDeepStrictEqual(calls.at(-1)?.activation, proof.activation)
  )
    return;
  if (
    earlier.some(
      ({ milestoneTiming: c }) =>
        c?.phase === 'trial' && c.node === id && c.evidence === proof.evidence,
    )
  )
    return proof.evidence;
}

/** An answer is prepared before the clock accepts the trial. Only a later commit activates it. */
export function committedObservation(events: readonly RecordEntry[], id: string, source?: string) {
  const commits = new Set<string>();
  for (let i = events.length - 1; i >= 0; i--) {
    const { milestoneTiming: clock, operatorObservation: answer, position, repair } = events[i]!;
    if (!source && position && repair?.milestone === id) return;
    if (
      answer?.milestone === id &&
      commits.has(answer.evidence) &&
      (!source || source === answer.evidence)
    )
      return answer;
    if (events[i]!.recoveredAnswer) {
      const evidence = recovered(events, i, id);
      if (evidence) commits.add(evidence);
    }
    if (clock?.phase === 'trial' && clock.node === id && clock.evidence)
      commits.add(clock.evidence);
  }
}

/** A committed rewind or superseding answer ends the frozen disposition. */
export function clearance(task: HostTask, id: string) {
  if (!task.config.localExploration) return;
  const latest = committedObservation(task.observations<RecordEntry>(), id);
  return latest?.evidenceOnly && latest;
}

export function unchanged(task: HostTask, node: Milestone) {
  const grant = clearance(task, node.id);
  const root = task.worktree;
  return !!(
    grant &&
    root &&
    grant.owner === node.owner &&
    task.config.localExploration &&
    task.evidence.includes(grant.evidence) &&
    grant.evidenceOnly &&
    task.evidence.includes(grant.evidenceOnly.source) &&
    grant.authority === task.capture.source.revision &&
    isDeepStrictEqual(node.criteria, grant.evidenceOnly.criteria) &&
    git(root, 'rev-parse', 'HEAD') === grant.head &&
    !contributionStatus(root, checkoutHistory(task, node.id))
  );
}
