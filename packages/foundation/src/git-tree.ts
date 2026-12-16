import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';

const localGit = Object.freeze({
  PATH: '/usr/bin:/bin',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
});

const historyOptions = [
  '--no-pager',
  '--no-replace-objects',
  '--literal-pathspecs',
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
  const { stdout } = await promisify(execFile)('/usr/bin/git', args, {
    cwd,
    signal,
    env: { ...localGit, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    encoding: 'utf8',
    maxBuffer: Infinity,
  });
  return stdout;
}

/** Run a local Git read without optional writes, user configuration or credential output. */
export function readGit(directory: string, ...args: string[]): string {
  try {
    return execFileSync('/usr/bin/git', ['--no-replace-objects', ...args], {
      cwd: directory,
      encoding: 'utf8',
      maxBuffer: Infinity,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: localGit,
    });
  } catch (error) {
    if (args[0] === 'grep' && (error as { status?: number }).status === 1) return '';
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
