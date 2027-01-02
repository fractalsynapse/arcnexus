import { posix } from 'node:path';
import { readGit as git, readGitLog } from '../../foundation/src/index.js';
import type { GuidanceSource } from '../../manager/src/index.js';

export interface ProjectSource extends GuidanceSource {
  readonly root: string;
  readonly revision: string;
  readonly remote: string;
  readonly files?: readonly string[];
  relativeImports?(): readonly { file: string; target: string }[];
  log?(args: readonly string[], signal: AbortSignal): Promise<string>;
  changedSince?(commit: string): readonly { path: string; kind: string }[];
  containingAny?(terms: readonly string[]): readonly string[];
  containing?(literal: string): readonly string[];
  fileHistory?(path: string): FileHistory;
  fileDates?(directory: string): ReadonlyMap<string, string>;
}

interface FileHistory {
  revisions: readonly { revision: string; updated: string }[];
  read(revision: string): string;
}

/** The local checkout does not resolve the requested Git commit. */
export class ProjectRevisionUnavailable extends Error {}

/** Open a fixed Git tree without consulting the worktree or contacting the remote. */
export function openProject(directory: string, requested = 'HEAD'): ProjectSource {
  const root = git(directory, 'rev-parse', '--show-toplevel').trim();
  const revision = resolveRevision(root, requested);
  const remote = git(root, 'config', '--get', 'remote.origin.url').trim();
  const entries = git(root, 'ls-tree', '-rz', revision).split('\0').filter(Boolean);
  const paths = Object.freeze(entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)));
  const files = Object.freeze(paths.filter((_, i) => /^100(?:644|755) blob /.test(entries[i]!)));
  const imports = () => relativeImports(root, revision, files);
  const containingAny = (terms: readonly string[]) => {
    if (!terms.length) return [];
    const patterns = terms.flatMap((term) => ['-e', term]);
    const matches = git(root, 'grep', '-I', '-F', '-l', '-z', ...patterns, revision, '--');
    const names = new Set(matches.split('\0'));
    return files.filter((path) => names.has(revision + ':' + path));
  };
  return Object.freeze({
    root,
    revision,
    remote,
    paths,
    files,
    log: (args: readonly string[], signal: AbortSignal) =>
      capturedLog(root, revision, files, args, signal),
    relativeImports: imports,
    changedSince: (commit: string) => changedPaths(root, revision, commit),
    containingAny,
    containing: (literal: string) => containingAny([literal]),
    ...capturedFiles(root, revision, new Set(paths)),
  });
}

function resolveRevision(root: string, requested: string) {
  try {
    return git(root, 'rev-parse', '--verify', '--end-of-options', `${requested}^{commit}`).trim();
  } catch (cause) {
    throw new ProjectRevisionUnavailable('The captured Git revision is unavailable', { cause });
  }
}

/** Read the last change for each path in a collection with one Git command. */
function capturedFileDates(root: string, revision: string, directory: string) {
  const args = ['--format=%x1f%cI', '--diff-filter=AMRT', '--name-only', '-z'];
  const records = git(root, '--literal-pathspecs', 'log', ...args, revision, '--', directory);
  let date = '';
  const dates = new Map<string, string>();
  for (const record of records.split('\0')) {
    if (record.startsWith('\x1f')) date = record.slice(1);
    else if (record && date) {
      const path = record.replace(/^\n/, '');
      if (!dates.has(path)) dates.set(path, date);
    }
  }
  return dates;
}

/** Read only the file revisions reachable from this captured tree. */
function capturedHistory(root: string, capture: string, path: string): FileHistory {
  const history = git(
    root,
    '--literal-pathspecs',
    'log',
    '--follow',
    '--find-renames',
    '--diff-filter=AMRT',
    '--format=format:%x00%H%x09%cI%x00',
    '--name-status',
    '-z',
    capture,
    '--',
    path,
  );
  const entries = historyEntries(history);
  return {
    revisions: [...entries].map(([revision, { updated }]) => ({ revision, updated })),
    read(revision) {
      const entry = entries.get(revision);
      if (!entry) throw new Error('File revision unavailable at the captured revision');
      return git(root, 'show', `${revision}:${entry.path}`);
    },
  };
}

/** Keep the destination path at a rename commit and the original path for its earlier commits. */
function historyEntries(history: string) {
  const fields = history.split('\0');
  const entries = new Map<string, { updated: string; path: string }>();
  let index = 0;
  while (index < fields.length) {
    const header = fields[index++];
    if (!header) continue;
    const [revision, updated] = header.split('\t');
    const status = fields[index++]?.trim();
    const source = fields[index++];
    const path = status?.startsWith('R') ? fields[index++] : source;
    if (!revision || !updated || !status || !path)
      throw new Error('Cannot read the captured Git file history');
    entries.set(revision, { updated, path });
  }
  return entries;
}

function capturedFiles(root: string, revision: string, byPath: ReadonlySet<string>) {
  return {
    /** Read an exact repository-relative path from the captured commit. */
    read(path: string) {
      if (!byPath.has(path)) throw new Error(`Missing from captured project: ${path}`);
      return git(root, 'show', `${revision}:${path}`);
    },
    fileHistory(path: string) {
      if (!byPath.has(path)) throw new Error(`Missing from captured project: ${path}`);
      return capturedHistory(root, revision, path);
    },
    fileDates: (directory: string) => capturedFileDates(root, revision, directory),
  };
}

/** Compare only commits reachable from the captured tree. Never consult mutable HEAD. */
function changedPaths(root: string, revision: string, commit: string) {
  if (git(root, 'merge-base', revision, commit).trim() !== commit)
    throw new ProjectRevisionUnavailable(
      'Comparison requires an ancestor of the captured revision',
    );
  const changes = git(
    root,
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    commit,
    revision,
    '--',
  ).split('\0');
  const paths = [];
  for (let index = 0; changes[index]; index += 2)
    paths.push({ kind: changes[index]!, path: changes[index + 1]! });
  return paths;
}

/** Never pass caller options or a caller-selected revision through to the Host Git process. */
async function capturedLog(
  root: string,
  revision: string,
  files: readonly string[],
  args: readonly string[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (args.length === 1 && ['--help', '-h'].includes(args[0]!))
    return 'git log [--oneline] [-- <tracked file> ...]\n';
  const oneline = args[0] === '--oneline';
  const [separator, ...paths] = oneline ? args.slice(1) : args;
  if (
    (separator !== undefined && separator !== '--') ||
    paths.some((path) => !files.includes(path))
  )
    throw new Error('Unavailable git log arguments or untracked path');
  return readGitLog(root, revision, paths, oneline, signal);
}

/** Advisory literal import sites from the immutable tree. The compiler remains authoritative. */
function relativeImports(root: string, revision: string, files: readonly string[]) {
  const known = new Set(files);
  const lines = git(
    root,
    'grep',
    '-I',
    '-z',
    '-E',
    `(from|import)[[:space:]]+['"]\\.`,
    revision,
    '--',
    '*.ts',
  );
  return lines.split('\n').flatMap((line) => {
    const [origin, text] = line.split('\0');
    if (!origin?.startsWith(revision + ':') || !text) return [];
    const file = origin.slice(revision.length + 1);
    if (!known.has(file)) return [];
    return Array.from(text.matchAll(/\b(?:from|import)\s+['"](\.\.?\/[^'"]+)['"]/g)).flatMap(
      (match) => {
        const path = posix.join(posix.dirname(file), match[1]!);
        const target = path.replace(/\.js$/, '.ts');
        return known.has(target) ? [{ file, target }] : [];
      },
    );
  });
}
