import { realpathSync } from 'node:fs';
import { readGit } from '../../foundation/src/index.js';
import { bareRepositoryPath } from '../../foundation/src/git-identity.js';
import { githubRepository } from './repository-read.js';

export { bareRepositoryPath };

/** Confirm that a trusted local binding names a direct bare repository. */
export function directBareRepository(remote: string, expected?: string) {
  const directory = bareRepositoryPath(remote);
  if (!directory || (expected !== undefined && expected !== directory)) return undefined;
  try {
    if (
      realpathSync(directory) === directory &&
      readGit(directory, 'rev-parse', '--is-bare-repository').trim() === 'true'
    )
      return directory;
  } catch {}
  return undefined;
}

/** Preserve GitHub catalog normalization and exact case-sensitive local repository paths. */
export function canonicalProjectRemote(remote: string) {
  if (bareRepositoryPath(remote)) return remote;
  const github = remote.replace(/\.git$/, '').toLowerCase() + '.git';
  if (githubRepository(github) && remote.startsWith('https://github.com/')) return github;
  return undefined;
}
