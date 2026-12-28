import { checkpointRecord } from './record-changes.js';
import { taskRepository, taskReview } from './repository.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import type { PublishedPull } from '../../collaboration/src/index.js';
import { resolvedConflictTree, stagingConflict, textConflictPaths } from './staging-repair.js';
import { git } from './git.js';
import { validateRetainedWork } from './architecture-adoption.js';
import type { HostTask } from './index.js';
import { boundContributor } from './contributor-import.js';
import type { Candidate, Verdict } from '../../verification/src/index.js';
import type { Publication } from '../../delivery/src/index.js';

interface Checkpoint {
  head: string;
  previous: string;
  parent: string;
}

interface History {
  baseRevision?: string;
  publication?: Publication;
  candidate?: Candidate;
  verdict?: Verdict;
  checkpoint?: Checkpoint;
  confirmed?: string;
  stagingPreparation?: { revision: string; preview?: { parent: string; tree: string } };
}

const leases = new WeakMap<HostTask, PublishedPull>();

/** Retain the public review identity separately from the private candidate under assessment. */
export function reviewLease(task: HostTask) {
  return leases.get(task);
}

async function observedPull(task: HostTask, signal: AbortSignal) {
  const provider = taskReview(task, signal);
  const contributor = boundContributor(task);
  return contributor
    ? provider.boundPublication(contributor.pr, task.branch)
    : provider.publication(task.branch!);
}

/** Recheck the provider binding and staging parent immediately before updating an open review. */
export async function validateReviewLease(task: HostTask, signal: AbortSignal) {
  const lease = reviewLease(task);
  if (!lease) return;
  const pull = await observedPull(task, signal);
  if (
    !pull ||
    pull.url !== lease.url ||
    pull.state !== 'open' ||
    pull.head !== lease.head ||
    pull.target !== lease.target ||
    (await taskRepository(task, signal).remoteHead(task.config.base)) !==
      task.config.capture.source.revision
  )
    throw new AgentActivityHold('Open review or staging changed before checkpoint publication', []);
  return lease.head;
}

/** Keep existing PR work bound to either the authorized import or an accepted publication. */
export async function observePreparedPublication(task: HostTask, signal: AbortSignal) {
  const contributor = boundContributor(task);
  const pull = await observedPull(task, signal);
  const history = task.observations<History & { publicationObserved?: { pull?: PublishedPull } }>();
  const prior = history.findLast((e) => e.publicationObserved?.pull)?.publicationObserved?.pull;
  if (prior?.state === 'open' && prior.url !== pull?.url)
    throw new AgentActivityHold('Retained review changed before preparation', []);
  if (!pull) return;
  if (!matchesPreparedPull(task, pull, contributor?.pr)) {
    if (contributor)
      throw new AgentActivityHold(
        'Contributor PR changed. Authorize a new head or restore the bound PR.',
        [],
      );
    throw new Error('An existing pull request must match a retained accepting publication');
  }
  if (history.some((e) => e.publication)) leases.set(task, { ...pull });
  task.note({ publicationObserved: { branch: task.branch, pull } });
}

/** Compare the open provider identity to the retained engineering checkpoints. */
function matchesPreparedPull(task: HostTask, pull: PublishedPull, imported?: string) {
  if (pull.state !== 'open' || pull.target !== task.config.base) return false;
  if (imported && pull.url !== imported) return false;
  const history = task.observations<History>();
  const publication = history.findLast(({ publication }) => publication)?.publication;
  const confirmed = history.findLast(({ confirmed }) => confirmed)?.confirmed;
  const checkpoint = history.findLast(({ checkpoint }) => checkpoint)?.checkpoint;
  if (![confirmed, checkpoint?.head, publication?.head].includes(pull.head)) return false;
  if (!publication) return Boolean(imported);
  return (
    publication.branch === task.branch &&
    publication.issue === task.issue &&
    publication.target === pull.target &&
    history.some(
      ({ verdict, candidate }) =>
        verdict?.kind === 'accepted' &&
        verdict.candidate === publication.candidate &&
        candidate?.digest === publication.candidate,
    )
  );
}

/** Confirm the admission and recover compatible prepared work through its existing checkpoint. */
export async function recoverPrepared(task: HostTask, signal: AbortSignal) {
  if (!task.config.fresh) throw new Error('The task does not have a verified current staging base');
  const history = task.observations<History>();
  const before = history.findLast(({ baseRevision }) => baseRevision)?.baseRevision;
  const { revision, root } = task.capture.source;
  if (!before || before === revision) return;
  const parent = await observedCheckpoint(task, before, history, signal);
  validateRetainedWork(task, task.capture);
  const prior = history.findLast((event) => event.stagingPreparation)?.stagingPreparation;
  const tree =
    prior?.revision === revision && prior.preview?.parent === parent
      ? prior.preview.tree
      : mergeCheckpoint(task, before, parent, revision);
  const record = checkpointRecord(task, parent, tree, undefined, revision);
  const head = git(root, 'commit-tree', tree, '-p', parent, '-p', revision, '-m', record.text);
  task.note({ checkpoint: { head, parent, previous: parent, record }, baseRevision: revision });
}

/** Require an already secured branch and the exact observed staging head before preparing recovery. */
async function observedCheckpoint(
  task: HostTask,
  before: string,
  history: readonly History[],
  signal: AbortSignal,
) {
  const { root, revision } = task.capture.source;
  const checkpoint = history.findLast((event) => event.checkpoint)?.checkpoint;
  const ref = `refs/heads/${task.branch}`;
  const branch = git(root, 'for-each-ref', '--format=%(objectname)', ref);
  const remote = reviewLease(task)?.head ?? history.findLast((e) => e.confirmed)?.confirmed;
  if (
    !checkpoint ||
    !remote ||
    branch !== checkpoint.head ||
    (remote !== branch &&
      (!reviewLease(task) || git(root, 'merge-base', remote, branch) !== remote))
  )
    throw new Error('Moved staging recovery needs the same secured local checkpoint');
  if (git(root, 'worktree', 'list', '--porcelain').split('\n').includes(`branch ${ref}`))
    throw new Error('Moved staging recovery needs the task worktree removed after its checkpoint');
  if (git(root, 'merge-base', checkpoint.head, revision) !== before)
    throw new Error('Moved staging does not descend from the retained checkpoint base');
  const provider = taskRepository(task, signal);
  if ((await provider.remoteHead(task.branch!)) !== remote)
    throw new Error('The observed issue branch differs from its secured checkpoint');
  if ((await provider.remoteHead(task.config.base)) !== revision)
    throw new Error('Staging changed while preparing checkpoint recovery');
  return checkpoint.head;
}

/** Compute an exact Git merge tree while keeping the worktree clean and all refs untouched. */
export function mergeCheckpoint(
  task: HostTask,
  expected: string,
  checkpoint: string,
  revision: string,
) {
  const result = inspectMerge(task, expected, checkpoint, revision);
  if (result.kind === 'conflict')
    throw stagingConflict(task, expected, checkpoint, revision, result.paths, result.diagnostic);
  return result.tree;
}

/** Compute the exact prospective tree for either a staging or a milestone integration. */
export function inspectMerge(
  task: HostTask,
  expected: string,
  checkpoint: string,
  revision: string,
  branch?: string,
) {
  try {
    const output = git(
      task.capture.source.root,
      'merge-tree',
      '--write-tree',
      ...(branch || task.journal.parallelPublication ? ['-z'] : []),
      checkpoint,
      revision,
    );
    return { kind: 'clean' as const, tree: output.split('\0')[0]! };
  } catch (error) {
    return resolveMergeFailure(task, expected, checkpoint, revision, error, branch);
  }
}

/** Route genuine conflicts through checked owner work while preserving Git's complete error. */
function resolveMergeFailure(
  task: HostTask,
  expected: string,
  checkpoint: string,
  revision: string,
  error: unknown,
  branch?: string,
) {
  const { failure, entries, diagnostic, tree } = mergeDiagnostics(error);
  if (
    (!branch && !task.journal.parallelPublication) ||
    failure.status !== 1 ||
    !entries.length ||
    !tree
  )
    throw new Error(diagnostic, { cause: error });
  const files = textConflictPaths(task, [expected, checkpoint, revision], entries, diagnostic);
  const resolved = resolvedConflictTree(
    task,
    { checkpoint, revision, paths: files },
    tree,
    expected,
    branch,
  );
  if (resolved) return { kind: 'clean' as const, tree: resolved };
  return { kind: 'conflict' as const, paths: files, diagnostic };
}

function mergeDiagnostics(error: unknown) {
  const failure = error as Error & {
    status?: number;
    stdout?: string | Buffer;
    stderr?: string | Buffer;
  };
  const output = failure.stdout?.toString() ?? '';
  const diagnostic = [failure.message, output.replaceAll('\0', '\n'), failure.stderr?.toString()]
    .filter(Boolean)
    .join('\n');
  const [tree, ...entries] = output.split('\0\0')[0]!.split('\0').filter(Boolean);
  return { failure, entries, diagnostic, tree };
}
