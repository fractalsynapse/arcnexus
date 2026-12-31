import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { git } from './git.js';

/** Export only Git-visible candidate bytes. The provider receives no .git or ignored environment. */
export function writeSnapshot(worktree: string, directory: string, shared = false) {
  const digest = snapshotDigest(worktree, directory);
  if (shared) chmodSync(directory, 0o755);
  return { directory: basename(directory), digest };
}

export function snapshotDigest(worktree: string, directory?: string) {
  const digest = createHash('sha256');
  const selected = git(worktree, 'ls-files', '-z', '--cached', '--others', '--exclude-standard');
  for (const path of [...new Set(selected.split('\0').filter(Boolean))].sort()) {
    const source = join(worktree, path);
    if (!existsSync(source) && !lstatMissingLink(source)) continue;
    const stat = lstatSync(source);
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(source) !== source)
      throw new Error('Unsafe Compose snapshot input: ' + path);
    const bytes = readFileSync(source);
    const mode = stat.mode & 0o111 ? 0o755 : 0o644;
    digest.update(JSON.stringify([path, mode, bytes.length])).update(bytes);
    if (!directory) continue;
    const destination = join(directory, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { mode, flag: 'wx' });
  }
  return digest.digest('hex');
}

/** Disallow a dangling alias while allowing tracked paths removed by a checked edit. */
function lstatMissingLink(path: string) {
  return Boolean(lstatSync(path, { throwIfNoEntry: false }));
}
