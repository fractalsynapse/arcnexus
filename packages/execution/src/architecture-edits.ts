import { localArchitecture } from './local-draft.js';
import { architectInvocation } from '../../architecture/src/index.js';
import {
  architectureGate,
  architectureIdentity,
  architectureQuestion,
  stewardSelection,
  type ArchitectureRecord,
  type ArchitectureProposal,
  type Capture,
} from '../../architecture/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { assertArchitectureOwner } from '../../architecture/src/proposal.js';
import { Architecture } from '../../architecture/src/index.js';
import { stewardAssignment } from './guided-work.js';
import { git } from './git.js';
import type { HostTask } from './index.js';
import { retainedLandedAdoption, verifiedStagingProgress } from './landed-authority.js';
import { protectedFingerprint, replaceProtected, StaleCheckedEdit } from './edits.js';
import { reconcileCheckpoint, saveCheckpoint } from './checkpoint.js';
import {
  architectureReviewLabel,
  readArchitectureDecision,
} from '../../architecture/src/review.js';

type HistoricalRead = 'verified-history' | { parent: string; tree: string };

/** Read the Architect guide bound to the actual admitted parent and delivery checkpoint. */
export function approvedGuide(task: HostTask, usage?: HistoricalRead) {
  const id = task.parent
    ?.observations<{ architectureDelivery?: string }>()
    .findLast(({ architectureDelivery }) => architectureDelivery)?.architectureDelivery;
  return id ? approvedArchitecture(task, id, usage) : undefined;
}

/** Recover a host-owned approval from the actual ancestor, never from candidate-supplied permission data. */
export function approvedArchitecture(task: HostTask, id: string, usage?: HistoricalRead) {
  const contribution = task
    .observations<{ architectureProposal?: ArchitectureRecord }>()
    .findLast(
      ({ architectureProposal }) =>
        architectureProposal?.proposal.contribution && architectureProposal.proposal.id === id,
    )?.architectureProposal;
  if (contribution) return approvedSteward(task, contribution);
  const parent = task.parent;
  const record = parent
    ?.observations<{ architectureProposal?: ArchitectureRecord }>()
    .findLast(
      ({ architectureProposal }) => architectureProposal?.proposal.id === id,
    )?.architectureProposal;
  if (!parent || !record || task.journal.parent !== parent.journal.run)
    throw new Error('Architecture delivery requires its admitted approval parent');
  const proposal = record.proposal;
  const selection = architectInvocation(parent).architect;
  if (!selection || proposal.contribution || proposal.id !== architectureIdentity(proposal))
    throw new Error('The exact architecture proposal changed');
  const receipt = approvedReceipt(parent, selection, proposal);
  if (!approvedBaseline(task, proposal, usage))
    throw new Error('Architecture proposal baseline changed; renewed approval is required');
  validateOwners(parent.capture, proposal, selection.component);
  return { ...record, receipt: receipt.evidence };
}

/** Historical reads reuse the approval without changing engineering authority. */
function approvedBaseline(task: HostTask, proposal: ArchitectureProposal, usage?: HistoricalRead) {
  const { id, baseline } = proposal;
  return (
    baseline === task.parent?.config.capture.source.revision &&
    (baseline === task.config.capture.source.revision ||
      retainedLandedAdoption(task, id) ||
      (usage !== undefined &&
        verifiedStagingProgress(task, baseline, usage === 'verified-history' ? undefined : usage)))
  );
}

/** Match the retained activation, assignment scope and separate human gate before granting a write. */
function approvedSteward(task: HostTask, record: ArchitectureRecord) {
  const { proposal } = record;
  const owner = proposal.contribution;
  const assignment = owner && stewardAssignment(task, owner.assignment);
  if (
    !owner ||
    !assignment ||
    owner.owner !== assignment.owner ||
    owner.execution !== (task.parent ?? task).taskID ||
    proposal.id !== architectureIdentity(proposal)
  )
    throw new Error('Invalid steward approval scope');
  const authority = new Architecture().capture(task.config.capture.source.root, owner.authority);
  assertStewardActivation(task, proposal, authority);
  validateOwners(authority, proposal, owner.owner, assignment.protectedPaths);
  const receipt = approvedReceipt(task, stewardSelection(owner.owner, authority), proposal);
  return { ...record, receipt: receipt.evidence };
}

/** Bind a steward draft to an observed successful activation at its exact workspace checkpoint. */
export function assertStewardActivation(
  task: HostTask,
  proposal: ArchitectureProposal,
  authority: Capture,
) {
  const owner = proposal.contribution!;
  const events = task.observations<StewardDraftObservations>();
  const start = events.find(
    ({ nativeStarted }) => nativeStarted?.activation === owner.activation,
  )?.nativeStarted;
  const end = events.find(
    ({ nativeFinished }) => nativeFinished?.activation === owner.activation,
  )?.nativeFinished;
  if (
    !start ||
    !end ||
    end.failure ||
    start.component !== owner.owner ||
    start.assignment !== owner.assignment ||
    start.activity !== stewardSelection(owner.owner, authority).activity ||
    start.revision !== owner.authority ||
    start.workspace !== proposal.baseline
  )
    throw new Error('Steward proposal has no matching scoped activation and checkpoint');
}

interface StewardDraftObservations {
  nativeStarted?: {
    activation: string;
    assignment: string;
    component: string;
    activity: string;
    revision: string;
    workspace: string;
  };
  nativeFinished?: { activation: string; failure?: string };
}

function validateOwners(
  authority: HostTask['capture'],
  proposal: ArchitectureProposal,
  owner: string,
  paths?: readonly string[],
) {
  for (const { path } of proposal.files) {
    if (path === authority.project.contractRegistry) continue;
    assertArchitectureOwner(authority, owner, path);
    if (paths && !paths.includes(path))
      throw new Error(`Path is outside the steward assignment: ${path}`);
  }
}

function approvedReceipt(
  parent: HostTask,
  selection: NonNullable<HostTask['capture']['project']['architect']>,
  proposal: ArchitectureProposal,
) {
  const local = localArchitecture(parent, proposal);
  if (local) return { evidence: local };
  const gate = architectureGate(proposal);
  const receipt =
    parent.decisionRecord(selection, gate, architectureReviewLabel) ??
    parent.decisionRecord(selection, gate, architectureQuestion(proposal));
  if (
    !receipt ||
    readArchitectureDecision(receipt.answer, {
      kind: 'architecture',
      id: proposal.id,
      baseline: proposal.baseline,
    }).action !== 'approve'
  )
    throw new Error('Architecture delivery requires the exact human approval receipt');
  return receipt;
}

/** Commit one exact human-approved batch before dependent work can start. */
export async function applyArchitecture(task: HostTask, id: string, signal: AbortSignal) {
  const { proposal, receipt } = approvedArchitecture(task, id);
  if (!task.worktree || !task.branch)
    throw new Error('Architecture application requires an issue worktree');
  await reconcileCheckpoint(task, signal);
  if (appliedArchitecture(task, id)) return;
  const head = git(task.worktree, 'rev-parse', 'HEAD');
  if (head !== proposal.baseline)
    throw new Error('Approved architecture checkpoint has moved; renewed approval is required');
  const pending = architectureFiles(task, proposal);
  for (const { file, before, after } of pending) {
    signal.throwIfAborted();
    replaceProtected(
      task.worktree,
      { path: file.path, expected: before, content: file.content },
      () => task.note({ architectureWrite: { id, receipt, path: file.path, before, after } }),
    );
  }
  assertCompleteArchitectureBatch(task, proposal);
  const checkpoint = saveCheckpoint(task, undefined, { approvedBatch: id });
  await reconcileCheckpoint(task, signal);
  if (!checkpoint) task.note({ unchangedApproval: id, head });
}

/** Recover the approved commit, including an explicitly recorded unchanged checkpoint. */
export function appliedArchitecture(task: HostTask, id: string) {
  const saved = task
    .observations<{
      approvedBatch?: string;
      checkpoint?: { head: string };
      unchangedApproval?: string;
      head?: string;
    }>()
    .findLast((event) => event.approvedBatch === id || event.unchangedApproval === id);
  const head = saved?.checkpoint?.head ?? saved?.head;
  if (!head) return;
  if (git(task.worktree!, 'merge-base', head, 'HEAD') !== head)
    throw new Error('The approved architecture checkpoint is outside the current branch');
  return head;
}

interface ArchitectureWrite {
  architectureWrite?: {
    id: string;
    receipt: string;
    path: string;
    before: string | null;
    after: string | null;
  };
}

/** Complete an interrupted approved batch before the abandoned worktree is checkpointed. */
export async function recoverArchitectureWrites(task: HostTask, signal: AbortSignal) {
  const events = task.observations<ArchitectureWrite & { checkpoint?: unknown }>();
  const id = events
    .slice(events.findLastIndex(({ checkpoint }) => checkpoint) + 1)
    .findLast(({ architectureWrite }) => architectureWrite)?.architectureWrite?.id;
  if (id) await applyArchitecture(task, id, signal);
}

/** Validate protected checkpoint contents against the original approved file and host write intent. */
export function architectureCheckpoint(
  task: HostTask,
  path: string,
  before: string | null,
  after: string | null,
) {
  const event = task
    .observations<ArchitectureWrite>()
    .findLast(
      ({ architectureWrite }) =>
        architectureWrite?.path === path &&
        architectureWrite.before === before &&
        architectureWrite.after === after,
    )?.architectureWrite;
  if (!event) return false;
  const { proposal, receipt } = approvedArchitecture(task, event.id);
  assertCompleteArchitectureBatch(task, proposal);
  const file = proposal.files.find((entry) => entry.path === path);
  return Boolean(
    file &&
    receipt === event.receipt &&
    (file.before === null ? null : textDigest(file.before)) === before &&
    (file.content === null ? null : textDigest(file.content)) === after,
  );
}

/** Prevent cleanup from recording a partially written approved batch after an interruption. */
function assertCompleteArchitectureBatch(task: HostTask, proposal: ArchitectureProposal) {
  for (const { path, content } of proposal.files) {
    const expected = content === null ? null : textDigest(content);
    if (protectedFingerprint(task.worktree!, path) !== expected)
      throw new Error(`Incomplete approved architecture batch: ${path}`);
  }
}

/** Validate the entire protected batch before its first write and recognize only journaled replayed files. */
function architectureFiles(task: HostTask, proposal: ArchitectureProposal) {
  return proposal.files.flatMap((file) => {
    const before = file.before === null ? null : textDigest(file.before);
    const after = file.content === null ? null : textDigest(file.content);
    const actual = protectedFingerprint(task.worktree!, file.path);
    const intended = task
      .observations<ArchitectureWrite>()
      .some(
        ({ architectureWrite }) =>
          architectureWrite?.id === proposal.id &&
          architectureWrite.path === file.path &&
          architectureWrite.before === before &&
          architectureWrite.after === after,
      );
    if (actual === after && intended) return [];
    if (actual !== before) throw new StaleCheckedEdit(file.path, actual);
    return [{ file, before, after }];
  });
}

export { refreshArchitecture } from './architecture-adoption.js';
