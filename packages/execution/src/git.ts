import { digest, type ObservedEdit } from './edits.js';
import { execFileSync } from 'node:child_process';
import {
  linkSync,
  existsSync,
  readFileSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isTransientReadFailure } from '../../collaboration/src/index.js';

/** Read or update local Git state without hooks or caller-selected index overrides. */
export function git(root: string, ...args: string[]) {
  return invoke(root, args);
}

interface CheckoutEvent {
  contributionWorkspace?: { id: string; branch: string; base: string };
  contributionBranch?: string;
  contributionMaterialized?: string;
  contributionCheckpoint?: { head: string; parent: string };
  dependencyIntent?: unknown;
  edits?: ObservedEdit[];
}

/** Keep the last actual checkout separate from commits made without rewriting the working files. */
export function checkoutHistory(task: import('./index.js').HostTask, id: string) {
  const events = task.observations<CheckoutEvent>();
  const binding = events.findLast((e) => e.contributionWorkspace?.id === id)?.contributionWorkspace;
  if (!binding) return { base: 'HEAD', updates: [], writes: [] };
  const own = events.filter((e) => e.contributionBranch === binding.branch);
  const last = own.findLastIndex((e) => e.contributionMaterialized);
  const base = own[last]?.contributionMaterialized ?? binding.base;
  const updates = own
    .slice(last + 1)
    .flatMap((e) =>
      e.contributionCheckpoint
        ? [{ ...e.contributionCheckpoint, delivery: !!e.dependencyIntent }]
        : [],
    );
  const writes = own.slice(last + 1).flatMap((e) => e.edits ?? []);
  return { base, updates, writes };
}
type Checkout = ReturnType<typeof checkoutHistory>;

/** A private contribution cannot inherit even ignored files from a previous writer. */
export function contributionStatus(root: string, history: Checkout) {
  requirePrivateCheckout(root, root);
  const status = git(
    root,
    'status',
    '--porcelain',
    '--ignored=matching',
    '--untracked-files=all',
    '-z',
  );
  if (!status) verifyContributionBytes(root, 'HEAD', history);
  return status;
}

/** Check bytes and modes against the admitted tree even when the index hides tracked changes. */
export function verifyContributionBytes(root: string, tree: string, history: Checkout) {
  requirePrivateCheckout(root, root);
  const sources = new Map<string, string | null>();
  for (const { head, parent, delivery } of history.updates)
    for (const path of gitChangedPaths(root, parent, head))
      sources.set(path, delivery ? head : null);
  if (tree !== 'HEAD')
    for (const path of gitChangedPaths(root, 'HEAD', tree)) sources.set(path, null);
  const files = git(root, 'ls-tree', '-rz', tree).split('\0').filter(Boolean);
  const directory = mkdtempSync(join(tmpdir(), 'arcnexus-expected-'));
  try {
    const render = renderer(root, directory);
    for (const entry of files) {
      const path = entry.slice(entry.indexOf('\t') + 1);
      const source = sources.get(path);
      verifyEntry(
        root,
        source === null ? undefined : render(source ?? history.base),
        entry,
        path,
        history.writes,
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Render each actual checkout once. Preserve the original attributes for untouched files. */
function renderer(root: string, directory: string) {
  const outputs = new Map<string, string>();
  return (tree: string) => {
    const prior = outputs.get(tree);
    if (prior) return prior;
    const checkout = mkdtempSync(join(directory, 'files-'));
    const env = { GIT_INDEX_FILE: checkout + '.index' };
    command(
      root,
      ['--work-tree=' + checkout, 'read-tree', '--no-sparse-checkout', '--reset', '-u', tree],
      env,
    );
    outputs.set(tree, checkout);
    return checkout;
  };
}

/** Compare exact working bytes with the last delivery or validated checked write for this path. */
function verifyEntry(
  root: string,
  checkout: string | undefined,
  entry: string,
  path: string,
  writes: ObservedEdit[],
) {
  const tab = entry.indexOf('\t');

  const [mode, type, blob] = entry.slice(0, tab).split(' ');
  const file = join(root, path);
  checkRegularEntry(file, path, mode, type);
  const expected = checkout ? readFileSync(join(checkout, path)) : gitBlob(root, blob!);
  const actualBytes = readFileSync(file);
  if (actualBytes.equals(expected)) return;
  const receipt = writes.findLast((e) => e.path === path);
  if (
    !receipt ||
    receipt.before !== digest(expected) ||
    receipt.after !== digest(actualBytes) ||
    !actualBytes.equals(gitBlob(root, blob!))
  )
    throw Error('Unrecorded contribution contents: ' + path);
}

/** Reject aliases and Git mode changes before reading a working file. */
function checkRegularEntry(file: string, path: string, mode?: string, type?: string) {
  const stat = lstatSync(file, { bigint: true });
  const actual = stat.mode & 0o100n ? '100755' : '100644';
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    type !== 'blob' ||
    mode !== actual ||
    realpathSync(file) !== file
  )
    throw Error('Unrecorded contribution entry: ' + path);
}

/** Trusted isolated recovery must not run external conversion programs on the Host. */
export function requirePrivateCheckout(root: string, checkout: string) {
  if (realpathSync(dirname(checkout)) !== dirname(checkout))
    throw Error('Aliased contribution parent');
  const directory = lstatSync(checkout, { throwIfNoEntry: false });
  if (directory) {
    const control = lstatSync(join(checkout, '.git'));
    if (!directory.isDirectory() || !control.isFile() || control.nlink !== 1)
      throw Error('Untrusted Git control file');
  }
  if (externalFilters(root).size)
    throw Error('External Git filters are unavailable for isolated recovery');
}

function externalFilters(root: string) {
  const keys = git(root, 'config', '--name-only', '--null', '--list').split('\0');
  return new Set(
    keys.flatMap((key) => /^(filter\..+)\.(process|clean|smudge)$/i.exec(key)?.[1] ?? []),
  );
}

/** Allow an ordinary clean dependency to proceed without executing any configured filters. */
export function pendingDependency(root: string) {
  const flags = [...externalFilters(root)].flatMap((key) => [
    '-c',
    key + '.required=false',
    '-c',
    key + '.process=',
    '-c',
    key + '.clean=',
  ]);
  if (!git(root, ...flags, 'status', '--porcelain', '--untracked-files=all')) return false;
  requirePrivateCheckout(root, root);
  return true;
}

/**
 * An interrupted Git writer can strand only its own scratch index. Publish
 * without replacing a live index or touching another writer's lock.
 */
export function populateRegistration(root: string, expected: string) {
  const index = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  if (existsSync(index)) return;
  const dir = mkdtempSync(join(dirname(index), 'restoring-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    command(root, ['read-tree', '--no-sparse-checkout', expected], env);
    const paths = command(root, ['ls-files', '-z'], env).toString().split('\0').filter(Boolean);
    const missing = paths.filter((path) => !lstatSync(join(root, path), { throwIfNoEntry: false }));
    if (missing.length)
      command(root, ['checkout-index', '--stdin', '-z'], env, missing.join('\0') + '\0');
    linkSync(env.GIT_INDEX_FILE, index);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

function command(root: string, args: string[], environment?: NodeJS.ProcessEnv, input?: string) {
  const command = '/usr/bin/git';
  const parameters = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args];
  return execFileSync(command, parameters, {
    cwd: root,
    maxBuffer: Infinity,
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    env: {
      PATH: '/usr/bin:/bin',
      HOME: process.env.HOME,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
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
  entry: { mode: string; blob: string };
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
    for (const { path, entry } of files)
      index('update-index', '--add', '--cacheinfo', entry.mode, entry.blob, path);
    return index('write-tree');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

interface ConflictBlobs {
  original: string;
  base?: string;
  incoming: string;
  repaired: string;
}

/** Retain Git's clean incoming hunks, then apply only a nonconflicting checked correction. */
export function mergeCheckedFile(root: string, blobs: ConflictBlobs) {
  const directory = mkdtempSync(join(tmpdir(), 'arcnexus-checked-merge-'));
  try {
    const original = join(directory, 'original');
    const base = join(directory, 'base');
    const incoming = join(directory, 'incoming');
    const repaired = join(directory, 'checked');
    writeFileSync(original, gitBlob(root, blobs.original));
    writeFileSync(base, blobs.base ? gitBlob(root, blobs.base) : Buffer.alloc(0));
    writeFileSync(incoming, gitBlob(root, blobs.incoming));
    writeFileSync(repaired, gitBlob(root, blobs.repaired));
    const baseline = command(root, ['merge-file', '--stdout', '--ours', original, base, incoming]);
    writeFileSync(incoming, baseline);
    const merged = command(root, ['merge-file', '--stdout', repaired, original, incoming]);
    writeFileSync(incoming, merged);
    return git(root, 'hash-object', '-w', '--no-filters', incoming);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Export only regular captured blobs, without checkout filters, local edits or symbolic links. */
export function writeDocuments(
  { root, revision, files }: import('../../architecture/src/index.js').ProjectSource,
  workspace: string,
) {
  if (!files) throw new Error('Missing captured document inventory');
  const requests = files.map((path) => revision + ':' + path + '\0').join('');
  const blobs = command(root, ['cat-file', '-z', '--batch=%(objectsize)'], undefined, requests);
  let offset = 0;
  for (const path of files) {
    if (path.split('/').some((part) => !part || part === '..' || part === '.' || part === '.git'))
      throw new Error('Unsafe captured document: ' + path);
    const separator = blobs.indexOf('\n', offset);
    const size = blobs.toString('ascii', offset, separator);
    const end = separator + 1 + Number(size);
    if (separator < offset || !/^\d+$/.test(size) || blobs[end] !== 10)
      throw new Error('Invalid captured document: ' + path);
    const destination = join(workspace, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, blobs.subarray(separator + 1, end), { flag: 'wx' });
    offset = end + 1;
  }
  if (offset !== blobs.length) throw new Error('Unexpected captured document data');
}

/** Exclude nested or unrelated repositories before preparing project tooling. */
export function assertRepository(worktree: string, root: string) {
  const repository = (root: string) =>
    realpathSync(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  if (
    repository(worktree) !== repository(root) ||
    git(worktree, 'rev-parse', '--show-toplevel') !== worktree
  )
    throw new Error('Workspace differs from assigned repository');
}

/** Measure the committed pair, ignoring intermediate rewrites and external diff drivers. */
export function committedDiff(root: string, parent: string, head: string) {
  return git(
    root,
    'diff',
    '--numstat',
    '-z',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    parent,
    head,
    '--',
  )
    .split('\0')
    .filter(Boolean)
    .map((row) => {
      const [added, deleted, ...parts] = row.split('\t');
      const path = parts.join('\t');
      return added === '-' || deleted === '-'
        ? { path }
        : { path, added: Number(added), deleted: Number(deleted) };
    });
}
