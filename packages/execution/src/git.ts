import { normalizedText } from './edits.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  renameSync,
  readdirSync,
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

const preview = new AsyncLocalStorage<{ root: string; index: string }>();

/** Preview exactly the retained index without locking or modifying the live one. */
export function previewIndex(root: string, work: () => string) {
  const live = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  const folder = mkdtempSync(join(tmpdir(), 'arcnexus-index-'));
  const index = join(folder, 'index');
  try {
    copyFileSync(live, index);
    return preview.run({ root, index }, work);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Read or update local Git state without hooks or caller-selected index overrides. */
export function git(root: string, ...args: string[]) {
  return invoke(root, args);
}

export interface Checkout {
  base: string;
  updates: { head: string; parent: string; delivery: boolean }[];
  recorded?: ReadonlySet<string>;
  validate?(root: string, path: string, before: Buffer, after: Buffer): void;
}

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

function pathOrigins(root: string, history: Checkout) {
  const sources = new Map<string, string | null>();
  for (const { head, parent, delivery } of history.updates)
    for (const path of gitChangedPaths(root, parent, head))
      sources.set(path, delivery ? head : null);
  return sources;
}

/** Resolve the actual prior checkout preimage for a converted, tracked edit. */
export function checkoutPreimage(root: string, path: string, history: Checkout) {
  const origin = pathOrigins(root, history).get(path);
  if (origin === null) return;
  const dir = mkdtempSync(join(tmpdir(), 'arcnexus-preimage-'));
  try {
    const file = join(renderer(root, dir)(origin ?? history.base), path);
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile() && realpathSync(file) === file)
      return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Check bytes and modes against the admitted tree even when the index hides tracked changes. */
export function verifyContributionBytes(root: string, tree: string, history: Checkout) {
  requirePrivateCheckout(root, root);
  const sources = pathOrigins(root, history);
  const staged = new Set(tree === 'HEAD' ? [] : gitChangedPaths(root, 'HEAD', tree));
  for (const path of staged) sources.set(path, null);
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
        staged.has(path) ? normalizedPreview : history.validate,
        !staged.has(path) && history.recorded?.has(path),
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The private staging preview has already validated the exact checked-write chain. */
function normalizedPreview(_root: string, path: string, blob: Buffer, raw: Buffer) {
  if (!blob.equals(normalizedText(raw))) throw Error('Unrecorded conversion: ' + path);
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
  validate: Checkout['validate'],
  recorded = false,
) {
  const tab = entry.indexOf('\t');

  const [mode, type, blob] = entry.slice(0, tab).split(' ');
  const file = join(root, path);
  checkRegularEntry(file, path, mode, type);
  const expected = checkout ? readFileSync(join(checkout, path)) : gitBlob(root, blob!);
  const actualBytes = readFileSync(file);
  if (!recorded && actualBytes.equals(expected)) return;
  if (!validate || git(root, 'hash-object', '--path=' + path, '--', path) !== blob)
    throw Error('Unrecorded contribution contents: ' + path);
  validate(root, path, expected, actualBytes);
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

/** Identify even a missing checkout by its unique, private administrative backpointer. */
function verifyAdministrativeRecord(common: string, path: string, branch: string, listed: boolean) {
  const registry = join(common, 'worktrees');
  if (!existsSync(registry) && !listed) return;
  const owners = readdirSync(registry, { withFileTypes: true }).filter((entry) => {
    if (!entry.isDirectory()) return false;
    const link = join(registry, entry.name, 'gitdir');
    const stat = lstatSync(link, { throwIfNoEntry: false });
    if (
      !stat?.isFile() ||
      stat.nlink !== 1 ||
      readFileSync(link, 'utf8').trimEnd() !== join(path, '.git')
    ) {
      const head = join(registry, entry.name, 'HEAD');
      if (
        lstatSync(head, { throwIfNoEntry: false })?.isFile() &&
        readFileSync(head, 'utf8').trimEnd() === 'ref: ' + branch.slice(7)
      )
        throw Error('Orphan contribution registration');
      return false;
    }
    assertUnlocked(join(registry, entry.name, 'index'));
    return true;
  });
  if (owners.length !== Number(listed)) throw Error('Missing or foreign contribution registration');
}

/** Never admit a writer or publish checkout files against a locked index. */
function assertUnlocked(index: string) {
  const stat = lstatSync(index, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Aliased Git index');
  if (lstatSync(index + '.lock', { throwIfNoEntry: false })) throw Error('Foreign Git index lock');
}

/** Check both directions of the link before inspecting the worktree's index or unlocking it. */
export function registeredCheckout(root: string, path: string, branch: string) {
  const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const registrations = git(root, 'worktree', 'list', '--porcelain', '-z')
    .split('\0\0')
    .map((row) => row.split('\0'));
  const rows = registrations.filter((row) => row[0] === 'worktree ' + path);
  const here = rows[0];
  if (rows.length > 1 || registrations.some((row) => row !== here && row.includes(branch)))
    throw Error('Ambiguous contribution registration');
  verifyAdministrativeRecord(common, path, branch, !!here);
  if (!existsSync(path)) return here;
  const control = join(path, '.git');
  const admin = readFileSync(control, 'utf8').trimEnd().slice('gitdir: '.length);
  if (!here || dirname(admin) !== join(common, 'worktrees') || realpathSync(admin) !== admin)
    throw Error('Foreign contribution registration');
  const link = join(admin, 'gitdir');
  const stat = lstatSync(link);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    readFileSync(link, 'utf8').trimEnd() !== control ||
    readFileSync(control, 'utf8').trimEnd() !== 'gitdir: ' + admin ||
    git(path, 'rev-parse', '--absolute-git-dir') !== admin ||
    git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir') !== common
  )
    throw Error('Foreign contribution registration');
  return here;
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
  if (root === checkout)
    assertUnlocked(git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index'));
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
  assertUnlocked(index);
  if (existsSync(index)) return;
  const dir = mkdtempSync(join(dirname(index), 'restoring-'));
  try {
    const stage = renderer(root, dir)(expected);
    const scratch = mkdtempSync(join(dirname(root), 'rendered-'));
    try {
      publishFiles(stage, root, scratch);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    assertUnlocked(index);
    if (lstatSync(index, { throwIfNoEntry: false })) throw Error('Concurrent index publication');
    renameSync(stage + '.index', index);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Publish complete files atomically on the destination filesystem. Never overwrite unexplained bytes. */
function publishFiles(stage: string, root: string, scratch: string) {
  for (const entry of readdirSync(stage, { withFileTypes: true })) {
    const source = join(stage, entry.name);
    const target = join(root, entry.name);
    const existing = lstatSync(target, { throwIfNoEntry: false });
    if (entry.isDirectory()) {
      if (!existing) mkdirSync(target);
      else if (!existing.isDirectory()) throw Error('Foreign checkout directory');
      publishFiles(source, target, scratch);
    } else if (!entry.isFile()) throw Error('Unrecorded contribution entry');
    else if (!existing) {
      const complete = join(scratch, 'complete');
      copyFileSync(source, complete);
      renameSync(complete, target);
    }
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
  const active = preview.getStore();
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
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1',
      ...(active?.root === root && { GIT_INDEX_FILE: active.index }),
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
