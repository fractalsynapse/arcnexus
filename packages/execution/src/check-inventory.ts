import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readGit, readGitBytes, textDigest } from '../../foundation/src/index.js';
import type { ActivityAuthority } from '../../architecture/src/index.js';
import { execute } from './process.js';

export interface RepositoryInventory {
  worktree: string;
  authority: ActivityAuthority;
}

/** Only the current HEAD object and index entries are needed for an inventory audit. */
export function inventoryInputs({ worktree, authority }: RepositoryInventory) {
  const remote = authority.project.remote;
  const revision = readGit(worktree, 'rev-parse', '--verify', 'HEAD^{commit}').trim();
  const entries = readGit(worktree, '-c', 'core.quotePath=true', 'ls-files', '--stage');
  if (readGit(worktree, 'ls-files', '--unmerged')) throw new Error('Ambiguous Git inventory');
  const digest = textDigest(JSON.stringify({ remote, revision, entries }));
  return { remote, revision, entries, digest };
}

/** Never copy checkout configuration, refs, hooks, alternate object paths or private bindings. */
async function prepare(root: string, repository: RepositoryInventory, signal: AbortSignal) {
  const { remote, revision, entries, digest } = inventoryInputs(repository);
  const git = async (args: string[], input?: string | Buffer) => {
    const env = { PATH: '/usr/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
    const result = await execute('/usr/bin/git', args, { cwd: root, signal, env, input });
    if (result.status !== 0) throw new Error('Cannot prepare check inventory: ' + result.stderr);
    return result.stdout.trim();
  };
  await git(['init', '--quiet', '--template=']);
  const commit = readGitBytes(repository.worktree, 'cat-file', 'commit', revision);
  const id = await git(['hash-object', '-w', '-t', 'commit', '--stdin'], commit);
  if (id !== revision) throw new Error('Inventory HEAD identity mismatch');
  const directory = join(root, '.git');
  writeFileSync(join(directory, 'HEAD'), id + '\n');
  writeFileSync(join(directory, 'shallow'), id + '\n');
  await git(['config', '--local', 'remote.origin.url', remote]);
  await git(['update-index', '--index-info'], entries);
  return { directory, digest };
}

export interface CheckInventory {
  directory: string;
  digest: string;
  current(): string;
}

export async function withInventory<T>(
  repository: RepositoryInventory,
  signal: AbortSignal,
  run: (inventory: CheckInventory) => Promise<T>,
) {
  const root = mkdtempSync(join(tmpdir(), 'arc-inventory-'));
  try {
    const { directory, digest } = await prepare(root, repository, signal);
    if (inventoryInputs(repository).digest !== digest)
      throw new Error('Git inventory changed during preparation');
    return await run({ directory, digest, current: () => inventoryInputs(repository).digest });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
