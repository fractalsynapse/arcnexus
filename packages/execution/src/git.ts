import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTransientReadFailure } from '../../collaboration/src/index.js';

/** Read or update local Git state without hooks or caller-selected index overrides. */
export function git(root: string, ...args: string[]) {
  return invoke(root, args);
}

/** Read an exact tracked preimage without removing significant trailing source bytes. */
export function gitSource(root: string, revision: string, path: string) {
  return invoke(root, ['show', `${revision}:${path}`], false);
}

/** Hash tracked bytes exactly, including binary preimages, without invoking filters. */
export function gitBlob(root: string, object: string) {
  return command(root, ['cat-file', 'blob', object]);
}

/** Compare reviewed paths as distinct additions and deletions, including both sides of a rename. */
export function gitChangedPaths(root: string, ...revisions: string[]) {
  return git(root, 'diff', ...revisions, '--name-only', '--no-renames', '-z', '--')
    .split('\0')
    .filter(Boolean);
}

/** Retry transient staging reads without an application time or attempt ceiling. */
export function remoteRead(root: string, ...args: string[]) {
  while (true) {
    try {
      return invoke(root, args);
    } catch (error) {
      if (!isTransientReadFailure(error)) throw error;
    }
  }
}

/** Keep Git execution settings common while retaining complete command output. */
function invoke(root: string, args: string[], trim = true) {
  const output = command(root, args).toString('utf8');
  return trim ? output.trimEnd() : output;
}

function command(root: string, args: string[], environment?: NodeJS.ProcessEnv) {
  const command = '/usr/bin/git';
  const parameters = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args];
  return execFileSync(command, parameters, {
    cwd: root,
    maxBuffer: Infinity,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: '/usr/bin:/bin',
      HOME: process.env.HOME,
      GIT_CONFIG_NOSYSTEM: '1',
      ...environment,
    },
  });
}

/** Compare the current prepared tree to the captured staging base without external diff tools. */
export function candidateDiff(worktree: string, base: string) {
  return git(worktree, 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', base);
}

export interface GitTreeFile {
  path: string;
  entry?: { mode: string; blob: string };
}

/** Replace validated entries in an isolated index without changing any worktree or branch. */
export function replaceTreeFiles(root: string, tree: string, files: readonly GitTreeFile[]) {
  const directory = mkdtempSync(join(tmpdir(), 'arcnexus-stage-resolution-'));
  const index = (...args: string[]) =>
    command(root, args, { GIT_INDEX_FILE: join(directory, 'index') })
      .toString('utf8')
      .trimEnd();
  try {
    index('read-tree', tree);
    for (const { path, entry } of files) {
      if (entry) index('update-index', '--add', '--cacheinfo', entry.mode, entry.blob, path);
      else index('update-index', '--force-remove', '--', path);
    }
    return index('write-tree');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
