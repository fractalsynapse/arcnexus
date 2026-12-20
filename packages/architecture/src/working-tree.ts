import { resolveAuthority } from './authority.js';
import { lstatSync, realpathSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readGit as git } from '../../foundation/src/index.js';
import { load, readProjectIdentity, type Component } from './catalog.js';
import { ownershipFindings, type OwnershipFinding } from './ownership.js';

export interface OwnershipAudit {
  source: { kind: 'working-tree'; root: string; remote: string; revision: string };
  paths: readonly string[];
  findings: readonly OwnershipFinding[];
}

/** Audit mutable declarations and the Git index inventory without capturing authority. */
export function checkOwnership(directory: string): OwnershipAudit {
  const { root, remote } = identity(directory);
  const revision = git(root, 'rev-parse', '--verify', 'HEAD^{commit}').trim();
  const inventory = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard');
  const paths = [...new Set(inventory.split('\0').filter(Boolean))].sort();
  const source = {
    paths,
    read: (path: string) => readFileSync(join(root, path), 'utf8'),
  };
  readProjectIdentity(source, remote);
  const components = load<Component>(source, 'components');
  for (const component of Object.values(components)) {
    if (!Array.isArray(component.owns) || !component.owns.every((path) => typeof path === 'string'))
      throw new Error(`Invalid catalog ownership: ${component.id}`);
  }
  return {
    source: { kind: 'working-tree', root, remote, revision },
    paths,
    findings: ownershipFindings(components, paths),
  };
}

/** Check proposed tracked bytes without returning an activatable authority. */
export function validateSpecification(directory: string): void {
  const { root, remote } = identity(directory);
  const paths = git(root, 'ls-files', '-z').split('\0').filter(Boolean);
  const regular = new Set(
    paths.filter((path) => {
      const file = join(root, path);
      return lstatSync(file, { throwIfNoEntry: false })?.isFile() && realpathSync(file) === file;
    }),
  );
  resolveAuthority({
    root,
    remote,
    paths,
    revision: 'working-tree',
    files: [...regular],
    read(path) {
      if (!regular.has(path)) throw new Error('Expected a regular tracked file: ' + path);
      return readFileSync(join(root, path), 'utf8');
    },
  });
}

function identity(directory: string) {
  const root = git(directory, 'rev-parse', '--show-toplevel').replace(/\n$/, '');
  const remote = git(root, 'config', '--get', 'remote.origin.url').trim();
  return { root, remote };
}
