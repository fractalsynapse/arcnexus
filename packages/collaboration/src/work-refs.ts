import { pathToFileURL } from 'node:url';
import { readGit } from '../../foundation/src/index.js';
import { managedRepository } from './managed-checkout.js';
import { directBareRepository } from './repository-identity.js';
import { gitWorkCheckpoint, type GitWorkCheckpoint } from './git-publication.js';
import { branchRef, repositoryGit, validGitBranch } from './git-process.js';
import type { ContributorPush } from './contributor-pull.js';

export interface WorkRefs {
  remoteHead(branch: string): Promise<string | undefined>;
  push(worktree: string, branch: string, head: string, previous?: string): Promise<void>;
  pushContributor?(worktree: string, contribution: ContributorPush): Promise<void>;
  deleteBranch?(branch: string): Promise<void>;
  retainRevision(directory: string, revision: string): Promise<unknown>;
}

export interface WorkRepositoryScope {
  staging: string;
  protectedBranch: string;
  dispatch?: (worktree: string, checkpoint: GitWorkCheckpoint) => Promise<void>;
}

export type WorkRepository = (
  remote: string,
  signal: AbortSignal,
  scope: WorkRepositoryScope,
) => WorkRefs;

/** Restrict an issue checkpoint to the identical work ref and its expected current object. */
export function bareWorkRefs(
  remote: string,
  staging: string,
  protectedBranch: string,
  signal: AbortSignal,
  dispatch?: (worktree: string, checkpoint: GitWorkCheckpoint) => Promise<void>,
): WorkRefs {
  const directory = directBareRepository(remote);
  if (!directory) throw new Error('Trusted bare Git repository is unavailable');
  return {
    async remoteHead(branch) {
      signal.throwIfAborted();
      return currentHead(directory, branch);
    },
    async push(worktree, branch, head, previous) {
      const checkpoint = { remote, branch, head, ...(previous && { previous }) };
      verifyRef(directory, checkpoint, staging, protectedBranch);
      await verifySource(worktree, checkpoint, signal);
      if (dispatch) return dispatch(worktree, checkpoint);
      await importWorkspace(directory, worktree, head, signal);
      await advanceWorkRef(directory, checkpoint, signal);
    },
    deleteBranch: (branch) => deleteBareBranch(directory, branch, staging, protectedBranch, signal),
    retainRevision: (checkout, revision) =>
      managedRepository({ directory: checkout, remote, revision }),
  };
}

/** Distinguish absent branches from ref aliases and unavailable local repositories. */
function currentHead(directory: string, branch: string) {
  if (!validGitBranch(branch)) throw new Error('Invalid Git branch');
  const ref = branchRef(branch);
  const observations = readGit(
    directory,
    'for-each-ref',
    '--format=%(objectname)%09%(symref)%09%(refname)',
    ref,
  );
  const entry = observations
    .split('\n')
    .map((line) => line.split('\t'))
    .find((line) => line[2] === ref);
  if (entry?.[1]) throw new Error('The Git work branch is symbolic');
  return entry?.[0];
}

/** Package checked objects over the hosted authority boundary without exposing the staging store. */
export async function packWorkCheckpoint(
  worktree: string,
  checkpoint: GitWorkCheckpoint,
  signal: AbortSignal,
) {
  await verifySource(worktree, checkpoint, signal);
  const { head, previous } = checkpoint;
  const pack = await repositoryGit(['pack-objects', '--revs', '--stdout', '--thin'], {
    signal,
    cwd: worktree,
    binary: true,
    input: head + '\n' + (previous ? '^' + previous + '\n' : ''),
  });
  return pack.toString('base64');
}

/** Accept the checked pack into the trusted bare store and compare only the work branch. */
export async function applyWorkCheckpoint(
  directory: string,
  staging: string,
  protectedBranch: string,
  checkpoint: GitWorkCheckpoint,
  pack: string,
  signal: AbortSignal,
) {
  if (!directBareRepository(checkpoint.remote, directory))
    throw new Error('The work checkpoint repository differs from the trusted binding');
  verifyRef(directory, checkpoint, staging, protectedBranch);
  await repositoryGit(['index-pack', '--stdin', '--fix-thin'], {
    cwd: directory,
    signal,
    input: Buffer.from(pack, 'base64'),
  });
  await advanceWorkRef(directory, checkpoint, signal);
}

async function deleteBareBranch(
  directory: string,
  branch: string,
  staging: string,
  protectedBranch: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!validGitBranch(branch) || [staging, protectedBranch, 'main'].includes(branch))
    throw new Error('Cannot delete this Git branch');
  await repositoryGit(['update-ref', '-d', branchRef(branch)], { cwd: directory, signal });
}

function verifyRef(
  directory: string,
  checkpoint: GitWorkCheckpoint,
  staging: string,
  protectedBranch: string,
) {
  const { branch, previous } = checkpoint;
  if ([staging, protectedBranch, 'main'].includes(branch))
    throw new Error('Checkpoint cannot update a protected Git branch');
  gitWorkCheckpoint.parse(checkpoint);
  if (currentHead(directory, branch) !== previous)
    throw new Error('The Git work branch changed before checkpointing');
}

async function verifySource(
  worktree: string,
  { remote, head, previous }: GitWorkCheckpoint,
  signal: AbortSignal,
) {
  if (readGit(worktree, 'config', '--local', '--get', 'remote.origin.url').trimEnd() !== remote)
    throw new Error('Checkpoint belongs to another Git repository');
  if (previous)
    await repositoryGit(['merge-base', '--is-ancestor', previous, head], { cwd: worktree, signal });
}

async function importWorkspace(
  directory: string,
  worktree: string,
  head: string,
  signal: AbortSignal,
) {
  await repositoryGit(
    [
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--',
      pathToFileURL(worktree).href,
      head,
    ],
    { cwd: directory, signal },
  );
}

async function advanceWorkRef(
  directory: string,
  { branch, head, previous }: GitWorkCheckpoint,
  signal: AbortSignal,
) {
  const actual = readGit(directory, 'rev-parse', '--verify', head + '^{commit}').trim();
  if (actual !== head) throw new Error('The exact checkpoint commit is unavailable');
  if (previous)
    await repositoryGit(['merge-base', '--is-ancestor', previous, head], {
      cwd: directory,
      signal,
    });
  await repositoryGit(
    ['update-ref', '--no-deref', branchRef(branch), head, previous ?? '0'.repeat(40)],
    { cwd: directory, signal },
  );
}
