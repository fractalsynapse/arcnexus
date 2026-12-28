import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const localGit = Object.freeze({
  PATH: '/usr/bin:/bin',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
});

const readOptions = ['--no-pager', '--no-replace-objects', '--literal-pathspecs'];

const diffOptions = [
  'diff',
  '--no-ext-diff',
  '--no-textconv',
  '--ignore-submodules=all',
  '--no-color',
];

const historyOptions = [
  ...readOptions,
  'log',
  '--no-patch',
  '--no-decorate',
  '--no-show-signature',
  '--no-notes',
  '--no-color',
];

/** Read committed history without pager, decoration, signature verification or external filters. */
export async function readGitLog(
  cwd: string,
  revision: string,
  paths: readonly string[],
  oneline: boolean,
  signal: AbortSignal,
) {
  const args = [
    ...historyOptions,
    oneline ? '--oneline' : '--format=medium',
    '--end-of-options',
    revision,
    '--',
    ...paths,
  ];
  return isolatedGit(cwd, args, signal);
}

async function isolatedGit(
  cwd: string,
  args: string[],
  signal: AbortSignal,
  environment?: NodeJS.ProcessEnv,
) {
  const { stdout } = await promisify(execFile)('/usr/bin/git', args, {
    cwd,
    signal,
    env: { ...localGit, ...environment, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    encoding: 'utf8',
    maxBuffer: Infinity,
  });
  return stdout;
}

type DiffFormat = '--stat' | '--name-only' | '--patch';

/** Keep the real index and local Git configuration outside the comparison. */
export async function readGitDiff(
  root: string,
  revision: string,
  workspace: string,
  format: DiffFormat,
  paths: readonly string[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const objects = readGit(root, 'rev-parse', '--path-format=absolute', '--git-path', 'objects');
  const directory = mkdtempSync(resolve(tmpdir(), 'arc-diff-'));
  try {
    const git = (...args: string[]) =>
      isolatedGit(workspace, [...readOptions, ...args], signal, {
        GIT_DIR: directory,
        GIT_WORK_TREE: workspace,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects.replace(/\n$/, '')),
      });
    await git('init', '--quiet', '--template=');
    await git('read-tree', '--end-of-options', revision);
    return await git(...diffOptions, format, '--', ...paths);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Run a local Git read without optional writes, user configuration or credential output. */
export function readGit(directory: string, ...args: string[]): string {
  return readGitBytes(directory, ...args).toString('utf8');
}

/** Preserve object identity for binary Git reads, including non-UTF-8 commit headers. */
export function readGitBytes(directory: string, ...args: string[]): Buffer {
  try {
    return execFileSync('/usr/bin/git', ['--no-replace-objects', ...args], {
      cwd: directory,
      maxBuffer: Infinity,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: localGit,
    });
  } catch (error) {
    if (args[0] === 'grep' && (error as { status?: number }).status === 1) return Buffer.alloc(0);
    throw new Error(`Cannot read Git project (${args[0]} ${args[1] ?? ''}) from ${directory}`, {
      cause: error,
    });
  }
}

/** List present tracked and nonignored untracked entries without following symlinks. */
export function workingTreePaths(root: string, regularFilesOnly = false) {
  const listed = readGit(root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z');
  return [...new Set(listed.split('\0').filter(Boolean))]
    .filter((path) => {
      try {
        const entry = lstatSync(resolve(root, path));
        return (
          entry.isFile() || (!regularFilesOnly && (entry.isSymbolicLink() || entry.isDirectory()))
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    })
    .sort();
}

/** Resolve immutable blob identities without reading the active writer's checkout. */
export async function capturedBlobs(root: string, revision: string, signal: AbortSignal) {
  const listing = await isolatedGit(
    root,
    [...readOptions, 'ls-tree', '-rz', '--end-of-options', revision],
    signal,
  );
  const blobs = new Map<string, string>();
  for (const entry of listing.split('\0')) {
    const split = entry.indexOf('\t');
    const [mode, type, hash] = entry.slice(0, split).split(' ');
    if (type === 'blob' && hash && (mode === '100644' || mode === '100755'))
      blobs.set(entry.slice(split + 1), hash);
  }
  return blobs;
}
