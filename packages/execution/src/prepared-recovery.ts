import { resolvedConflictTree, stagingConflict, textConflictPaths } from './staging-repair.js';
import { git } from './git.js';
import { validateRetainedWork } from './architecture-adoption.js';
import type { HostTask } from './index.js';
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

/** Permit repair of an observed open PR only when it belongs to a recorded accepted publication. */
export async function observePreparedPublication(task: HostTask, signal: AbortSignal) {
  const pull = await task.provider(signal).publication(task.branch!);
  if (!pull) return;
  const history = task.observations<History>();
  const publication = history.findLast((event) => event.publication)?.publication;
  const accepted = history.findLast(
    ({ verdict, candidate }) =>
      verdict?.kind === 'accepted' &&
      verdict.candidate === publication?.candidate &&
      candidate?.digest === publication?.candidate,
  );
  const confirmed = history.findLast((event) => event.confirmed)?.confirmed;
  const checkpoint = history.findLast((event) => event.checkpoint)?.checkpoint;
  if (
    !publication ||
    publication.branch !== task.branch ||
    publication.issue !== task.issue ||
    pull.state !== 'open' ||
    pull.target !== publication.target ||
    publication.target !== task.config.base ||
    !accepted ||
    (pull.head !== publication.head && pull.head !== confirmed && pull.head !== checkpoint?.head)
  )
    throw new Error('An existing pull request must match a retained accepting publication');
  task.note({ publicationObserved: { branch: task.branch, pull } });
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
  const head = git(
    root,
    'commit-tree',
    tree,
    '-p',
    parent,
    '-p',
    revision,
    '-m',
    `chore: reconcile prepared checkpoint with staging (#${task.issue})`,
  );
  task.note({ checkpoint: { head, parent, previous: parent }, baseRevision: revision });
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
  const confirmed = history.findLast((event) => event.confirmed)?.confirmed;
  const ref = `refs/heads/${task.branch}`;
  const branch = git(root, 'for-each-ref', '--format=%(objectname)', ref);
  if (!checkpoint || checkpoint.head !== confirmed || branch !== confirmed)
    throw new Error('Moved staging recovery needs the same secured local checkpoint');
  if (git(root, 'worktree', 'list', '--porcelain').split('\n').includes(`branch ${ref}`))
    throw new Error('Moved staging recovery needs the task worktree removed after its checkpoint');
  if (git(root, 'merge-base', checkpoint.head, revision) !== before)
    throw new Error('Moved staging does not descend from the retained checkpoint base');
  const provider = task.provider(signal);
  if ((await provider.remoteHead(task.branch!)) !== checkpoint.head)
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
  try {
    const output = git(
      task.capture.source.root,
      'merge-tree',
      '--write-tree',
      ...(task.journal.parallelPublication ? ['-z'] : []),
      checkpoint,
      revision,
    );
    return output.split('\0')[0]!;
  } catch (error) {
    return resolveMergeFailure(task, expected, checkpoint, revision, error);
  }
}

/** Route genuine conflicts through checked owner work while preserving Git's complete error. */
function resolveMergeFailure(
  task: HostTask,
  expected: string,
  checkpoint: string,
  revision: string,
  error: unknown,
) {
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
  if (!task.journal.parallelPublication || failure.status !== 1 || !entries.length || !tree)
    throw new Error(diagnostic, { cause: error });
  const files = textConflictPaths(task, [expected, checkpoint, revision], entries, diagnostic);
  const resolved = resolvedConflictTree(
    task,
    { checkpoint, revision, paths: files },
    tree,
    expected,
  );
  if (resolved) return resolved;
  throw stagingConflict(task, expected, checkpoint, revision, files, diagnostic);
}
