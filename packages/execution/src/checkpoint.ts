import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reviewLease, validateReviewLease } from './prepared-recovery.js';
import { currentContribution } from './milestone-workspace.js';
import { publishTaskProgress } from './task-records.js';
import { checkpointRecord } from './record-changes.js';
import { taskRepository } from './repository.js';
import type { ActivityCheckpoint } from '../../workflow/src/index.js';
import {
  normalizedText,
  digest,
  editFingerprint,
  protectedFingerprint,
  type ObservedEdit,
} from './edits.js';
import { Architecture } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import { checkoutPreimage, committedDiff, git, gitBlob, gitChangedPaths } from './git.js';
import { boundContributor } from './contributor-import.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import { architectureCheckpoint } from './architecture-edits.js';

interface CommitCheckpoint {
  readonly head: string;
  readonly previous: string;
  readonly parent: string;
  readonly activity?: ActivityCheckpoint;
  readonly record?: ReturnType<typeof checkpointRecord>;
}

interface CheckpointEvent {
  checkpoint?: CommitCheckpoint;
  confirmed?: string;
  editIntent?: readonly ObservedEdit[];
  owner?: string;
  authority?: string;
}

type Converted = { path: string; digest: string };
interface CheckoutEvent extends CheckpointEvent {
  contributionNode?: string;
  activity?: string;
  edits?: ObservedEdit[];
  contributionWorkspace?: { id: string; branch: string; base: string };
  contributionBranch?: string;
  contributionMaterialized?: string;
  contributionCheckpoint?: { head: string; parent: string; converted?: Converted[] };
  dependencyIntent?: unknown;
}

/** Keep the last actual checkout separate from commits made without rewriting the working files. */
export function checkoutHistory(task: HostTask, id: string): import('./git.js').Checkout {
  const events = task.observations<CheckoutEvent>();
  const binding = events.findLast((e) => e.contributionWorkspace?.id === id)?.contributionWorkspace;
  if (!binding) return { base: 'HEAD', updates: [] };
  const own = events.filter((e) => e.contributionBranch === binding.branch);
  const last = own.findLastIndex((e) => e.contributionMaterialized);
  const base = own[last]?.contributionMaterialized ?? binding.base;
  const intents = own.slice(last + 1);
  const updates = intents.flatMap((e) =>
    e.contributionCheckpoint
      ? [{ ...e.contributionCheckpoint, delivery: !!e.dependencyIntent }]
      : [],
  );
  return {
    base,
    updates,
    recorded: new Set(updates.flatMap((e) => e.converted?.map((c) => c.path) ?? [])),
    validate(root, path, before, after) {
      const state = writeHistory(root, path, digest(before), intents);
      checkedWrites(task, path, state.original, digest(after), state.remaining, root);
    },
  };
}

/** A supplier resets a path. A local checkpoint keeps the bytes actually written by the Host. */
function writeHistory(root: string, path: string, blob: string | null, events: CheckoutEvent[]) {
  const at = events.findLastIndex(
    (e) =>
      e.contributionCheckpoint &&
      gitChangedPaths(
        root,
        e.contributionCheckpoint.parent,
        e.contributionCheckpoint.head,
      ).includes(path),
  );
  const remaining = events.slice(at + 1);
  const change = events[at];
  if (!change || change.dependencyIntent) return { original: blob, at, remaining };
  const saved = change.contributionCheckpoint?.converted?.find((e) => e.path === path);
  return { original: saved?.digest ?? blob, at, remaining };
}

/** A normalized blob needs both the recorded checked write and its actual checkpoint digest. */
export function matchesCheckedDocument(
  task: HostTask,
  branch: string,
  node: { id: string; owner: string },
  path: string,
  blob: string,
) {
  const root = task.config.capture.source.root;
  const stored = digest(gitBlob(root, blob));
  const records = task.observations<CheckoutEvent>().filter((e) => e.contributionBranch === branch);
  const { at, original } = writeHistory(root, path, stored, records);
  if (at < 0 || records[at]?.dependencyIntent) return false;
  const writer = records.slice(0, at).findLast((e) => e.edits?.some((edit) => edit.path === path));
  const edit = writer?.edits?.findLast((e) => e.path === path);
  return (
    writer?.contributionNode === node.id &&
    writer.owner === node.owner &&
    writer.activity === 'documentation' &&
    edit?.after === original &&
    (stored === edit.after || stored === edit.normalized)
  );
}

/** Commit checked work and move the activity cursor only after the remote checkpoint is observed. */
export async function checkpoint(
  task: HostTask,
  activity: ActivityCheckpoint,
  signal: AbortSignal,
) {
  const save = saveCheckpoint(task, activity);
  if (save) await reconcileCheckpoint(task, signal);
  else {
    if (task.branch && pendingCheckpoints(task.observations<CheckpointEvent>()).length)
      await reconcileCheckpoint(task, signal);
    task.note({ activation: activity });
  }
  if (!currentContribution(task)) await publishTaskProgress(task, signal);
}

/** Protect checked edits before a workspace is removed, including failure during an operation. */
export function saveCheckpoint(
  task: HostTask,
  activity?: ActivityCheckpoint,
  receipt?: Record<string, unknown>,
) {
  const { worktree, branch, issue } = task;
  if (!worktree || !branch || !issue || !git(worktree, 'status', '--porcelain')) return undefined;
  const parent = git(worktree, 'rev-parse', 'HEAD');
  const converted: Converted[] = [];
  const tree = stageCheckedTree(task, converted);
  const record = checkpointRecord(task, parent, tree, activity);
  const head = git(worktree, 'commit-tree', tree, '-p', parent, '-m', record.text);
  const previous =
    task.observations<CheckpointEvent>().findLast(({ checkpoint }) => checkpoint)?.checkpoint
      ?.head ?? '';
  const state = { head, parent, previous, activity, record };
  const saved = {
    ...state,
    ...(converted.length && { converted }),
  };
  task.note({
    checkpoint: saved,
    ...(!!receipt?.approvedBatch && { diff: committedDiff(worktree, parent, head) }),
    ...receipt,
  });
  git(worktree, 'update-ref', `refs/heads/${branch}`, head, parent);
  return saved;
}

/** Publish only the accepted tip using the original observed ref as the lease. */
export async function releaseReviewUpdates(
  task: HostTask,
  head: string,
  signal: AbortSignal,
  checkBase: () => Promise<void>,
) {
  const previous = await validateReviewLease(task, signal);
  if (!previous) return;
  await checkBase();
  const pending = pendingCheckpoints(task.observations<CheckpointEvent>());
  const latest = pending.at(-1);
  if (latest) {
    if (latest.head !== head) throw Error('Accepted checkpoint changed before review update');
    await observeCheckpoint(task, task.branch!, { ...latest, previous }, signal);
    task.note({ confirmed: head });
  }
}

/** Reconcile all recorded commits in order, observing a prior push before any repeated mutation. */
export async function reconcileCheckpoint(task: HostTask, signal: AbortSignal) {
  const { branch } = task;
  if (!branch) throw new Error('Checkpoint requires an issue branch');
  const events = task.observations<CheckpointEvent>();
  const last = events.findLast(({ confirmed }) => confirmed)?.confirmed;
  const pending = pendingCheckpoints(events);
  if (pending.length) {
    const latest = pending.at(-1)!;
    if (reviewLease(task) && !currentContribution(task)) {
      await retainReviewedCheckpoint(task, branch, latest, signal);
      return;
    }
    for (const saved of pending) {
      if (!currentContribution(task))
        await observeCheckpoint(task, branch, saved, signal, latest.head);
      else if (currentContribution(task)!.head() !== latest.head)
        throw Error('Changed contribution checkpoint');
      task.note({
        confirmed: saved.head,
        ...(saved.activity ? { activation: saved.activity } : {}),
      });
    }
    return;
  }
  if (currentContribution(task)) return;
  const saved = events.findLast(({ checkpoint }) => checkpoint?.head === last)?.checkpoint;
  if (saved) await observeCheckpoint(task, branch, { ...saved, previous: saved.head }, signal);
  else if (await taskRepository(task, signal).remoteHead(branch))
    throw new Error(`Untracked issue branch already exists: ${branch}`);
}

/** Find saves after the exact commit confirmed, even when its acknowledgement arrived later. */
function pendingCheckpoints(events: readonly CheckpointEvent[]) {
  const confirmation = events.findLastIndex(({ confirmed }) => confirmed);
  const confirmed = events[confirmation]?.confirmed;
  const saved = confirmed
    ? events.findLastIndex(
        ({ checkpoint }, index) => index <= confirmation && checkpoint?.head === confirmed,
      )
    : -1;
  return events
    .slice((saved === -1 ? confirmation : saved) + 1)
    .flatMap(({ checkpoint }) => (checkpoint ? [checkpoint] : []));
}

/** Observe the exact ref, then use its observed head as the lease for an authorized push. */
async function observeCheckpoint(
  task: HostTask,
  branch: string,
  saved: CommitCheckpoint,
  signal: AbortSignal,
  latest = saved.head,
) {
  const provider = taskRepository(task, signal);
  const observed = await provider.remoteHead(branch);
  const contributor = boundContributor(task);
  if (contributor && (!observed || (observed !== saved.head && observed !== saved.previous)))
    throw new AgentActivityHold(
      'Contributor branch changed or is unavailable. Authorize a new head to continue.',
      [],
    );
  if ((observed || reviewLease(task)) && observed !== saved.head && observed !== saved.previous)
    throw new Error(`Remote checkpoint changed for ${branch}`);
  if (observed === saved.head) await ensureObject(task, branch, saved.head, signal);
  ensureLocal(task, branch, saved, latest);
  if (observed === saved.head) return;
  await pushCheckpoint(task, signal, branch, saved.head, observed, contributor);
  if ((await provider.remoteHead(branch)) !== saved.head)
    throw new Error(`Git did not confirm checkpoint ${saved.head}`);
}

/** Update a contributor ref only through its bound, ancestry-checked transport. */
async function pushCheckpoint(
  task: HostTask,
  signal: AbortSignal,
  branch: string,
  head: string,
  observed: string | undefined,
  contributor: ReturnType<typeof boundContributor>,
) {
  const { root } = task.capture.source;
  const repository = taskRepository(task, signal);
  if (contributor) {
    if (!repository.pushContributor)
      throw new AgentActivityHold(
        'The Git binding cannot update the authorized contributor ref',
        [],
      );
    await repository.pushContributor(root, {
      pr: contributor.pr,
      issue: contributor.issue,
      branch,
      target: task.config.base,
      head: head,
      previous: observed!,
    });
  } else await repository.push(root, branch, head, observed);
}

/** Fetch a recorded checkpoint object if the local ref and workspace were removed. */
async function ensureObject(task: HostTask, branch: string, commit: string, signal: AbortSignal) {
  const { root } = task.capture.source;
  try {
    git(root, 'cat-file', '-e', `${commit}^{commit}`);
  } catch {
    if (task.journal.parallelPublication)
      return taskRepository(task, signal).retainRevision(root, commit);
    git(root, 'fetch', '--no-tags', 'origin', `refs/heads/${branch}`);
    if (git(root, 'rev-parse', 'FETCH_HEAD^{commit}') !== commit)
      throw new Error(`Remote checkpoint changed while fetching ${branch}`);
  }
}

/** Reattach a saved commit only when the local reference is absent, unchanged, or its recorded parent. */
function ensureLocal(task: HostTask, branch: string, checkpoint: CommitCheckpoint, latest: string) {
  const root = task.capture.source.root;
  const ref = `refs/heads/${branch}`;
  const current = git(root, 'for-each-ref', '--format=%(objectname)', ref);
  if (current === checkpoint.head) return;
  if (current === latest && git(root, 'merge-base', current, checkpoint.head) === checkpoint.head)
    return;
  if (current && current !== checkpoint.parent)
    throw new Error(`Local checkpoint branch changed for ${branch}`);
  git(root, 'update-ref', ref, checkpoint.head, current || '0'.repeat(40));
}

/** Use the same Git tree admission before checkpoints and before independent review. */
export function stageCheckedTree(task: HostTask, converted?: Converted[]) {
  const worktree = task.worktree!;
  const { revision } = task.config.capture.source;
  const head = git(worktree, 'rev-parse', 'HEAD');
  const events = task.observations<CheckpointEvent>();
  const confirmed =
    events.findLast(({ confirmed }) => confirmed)?.confirmed ??
    currentContribution(task)?.binding.base ??
    revision;
  const saved = events.findLast(({ checkpoint }) => checkpoint)?.checkpoint;
  if (head !== (saved?.head ?? confirmed)) throw new Error('Unrecorded commit in task workspace');
  const from = events.findLastIndex(({ checkpoint }) => checkpoint?.head === head);
  const intents = events.slice(from + 1);
  const staged = gitChangedPaths(worktree, '--cached', 'HEAD');
  const paths = pendingPaths(worktree, staged);
  const expected = [...paths].map((path) =>
    checkedPathState(task, path, head, intents, staged.includes(path)),
  );
  git(worktree, 'add', '-A', '--', '.');
  for (const { path, after, mode, raw } of expected) {
    const entry = snapshot(worktree, '', path);
    assertSnapshot(path, entry, mode, after);
    if (raw && raw !== entry.digest) converted?.push({ path, digest: raw });
  }
  return git(worktree, 'write-tree');
}

function checkedPathState(
  task: HostTask,
  path: string,
  head: string,
  intents: CheckpointEvent[],
  staged: boolean,
) {
  const root = task.worktree!;
  const before = snapshot(root, head, path);
  const after = protectedFingerprint(root, path);
  const scope = currentContribution(task);
  let original = before.digest;
  const first = intents.flatMap((e) => e.editIntent ?? []).find((e) => e.path === path);
  if (scope && first?.before !== original) {
    const all = task
      .observations<CheckoutEvent>()
      .filter((e) => e.contributionBranch === scope.branch);
    const own = all.slice(all.findLastIndex((e) => e.contributionMaterialized) + 1);
    const state = writeHistory(root, path, original, own);
    const prior = checkoutPreimage(root, path, checkoutHistory(task, scope.binding.id));
    original = prior ? digest(prior) : state.original;
    intents = state.remaining;
  }
  const allowed = checkedWrites(task, path, original, after, intents);
  const hashes = scope && after ? stagedDigests(root, path, after) : new Set([after]);
  if (staged) allowConversions(intents, path, allowed);
  if (staged)
    assertSnapshot(path, snapshot(root, '', path), before.mode, new Set([...allowed, ...hashes]));
  return { path, after: hashes, mode: before.mode, raw: after };
}

function allowConversions(intents: CheckpointEvent[], path: string, allowed: Set<string | null>) {
  for (const { editIntent } of intents)
    for (const edit of editIntent ?? [])
      if (edit.path === path && edit.normalized && allowed.has(edit.after))
        allowed.add(edit.normalized);
}

function stagedDigests(root: string, path: string, after: string) {
  const raw = readFileSync(join(root, path));
  if (digest(raw) !== after) throw Error('Unrecorded write: ' + path);
  const hashes = new Set<string | null>([after]);
  if (raw.includes('\r\n')) {
    const blob = git(root, 'hash-object', '-w', '--path=' + path, '--', path);
    const normalized = normalizedText(raw);
    if (normalized.equals(gitBlob(root, blob))) hashes.add(digest(normalized));
  }
  return hashes;
}

function pendingPaths(worktree: string, staged: string[]) {
  return new Set([
    ...staged,
    ...gitChangedPaths(worktree, 'HEAD'),
    ...git(worktree, 'ls-files', '--others', '--exclude-standard', '-z')
      .split('\0')
      .filter(Boolean),
  ]);
}

/** Identify the bytes and Git mode of the original tree or current stage-zero entry. */
function snapshot(worktree: string, revision: string, path: string) {
  const [mode, type, oid] = (
    revision
      ? git(worktree, '--literal-pathspecs', 'ls-tree', revision, '--', path)
      : git(worktree, '--literal-pathspecs', 'ls-files', '--stage', '--', path)
  ).split(/\s+/);
  const blob = revision ? oid : type;
  if (!mode) return { mode: '100644', digest: null };
  if (!blob || !['100644', '100755'].includes(mode) || (!revision && oid !== '0'))
    throw new Error(`Unsafe Git entry in task checkpoint: ${path}`);
  return { mode, digest: digest(gitBlob(worktree, blob)) };
}

function assertSnapshot(
  path: string,
  entry: ReturnType<typeof snapshot>,
  mode: string,
  allowed: Set<string | null>,
) {
  if (!allowed.has(entry.digest) || (entry.digest !== null && entry.mode !== mode))
    throw new Error(`Unrecorded contents or mode in task checkpoint: ${path}`);
}

/** Reconcile each write using its original ownership and a continuous preimage chain. */
function checkedWrites(
  task: HostTask,
  path: string,
  before: string | null,
  after: string | null,
  intents: readonly CheckpointEvent[],
  workspace = task.worktree!,
) {
  const allowed = new Set([before]);
  if (before !== after && architectureCheckpoint(task, path, before, after))
    return allowed.add(after);
  let previous = before;
  for (const { editIntent, owner, authority } of intents) {
    const edit = editIntent?.find((entry) => entry.path === path);
    if (!edit) continue;
    if (edit.after === previous && allowed.has(edit.before)) continue;
    if (!owner || !authority || edit.before !== previous)
      throw new Error(`Broken write receipt chain in task checkpoint: ${path}`);
    const capture =
      authority === task.capture.source.revision
        ? task.capture
        : new Architecture().capture(task.config.capture.source.root, authority);
    if (editFingerprint(workspace, capture, owner, path) !== after)
      throw new Error(`Unrecorded contents in task checkpoint: ${path}`);
    previous = edit.after;
    allowed.add(previous);
  }
  if (!allowed.has(after)) throw new Error(`Unrecorded contents in task checkpoint: ${path}`);
  return allowed;
}

/** Only a re-opened review may use a locally checked, still unpublished checkpoint. */
export function validateWorkspaceHead(task: HostTask, base: string) {
  const events = task.observations<CheckpointEvent>();
  const expected = reviewLease(task)
    ? events.findLast((e) => e.checkpoint)?.checkpoint?.head
    : events.findLast((e) => e.confirmed)?.confirmed;
  const local = git(task.capture.source.root, 'rev-parse', 'refs/heads/' + task.branch);
  if (local !== (expected ?? base))
    throw Error('The task branch diverged from its recorded checkpoint');
}

/** Confirm a previously pushed candidate only after both the PR and branch independently match it. */
async function retainReviewedCheckpoint(
  task: HostTask,
  branch: string,
  latest: CommitCheckpoint,
  signal: AbortSignal,
) {
  const expected = reviewLease(task)!.head;
  const observed = await taskRepository(task, signal).remoteHead(branch);
  if (observed !== expected) {
    const record = { branch, expected, observed: observed ?? null };
    const proof = task.store('review-branch-mismatch.json', JSON.stringify(record));
    task.note({ reviewBranchMismatch: { ...record, proof } });
    throw new AgentActivityHold('Open review and branch differ during recovery', [proof]);
  }
  ensureLocal(task, branch, latest, latest.head);
  if (observed === latest.head) task.note({ confirmed: observed });
}
