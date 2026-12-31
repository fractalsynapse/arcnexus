import type { ActivityAuthority } from './authority.js';
export { resolveAuthority as captureProject } from './authority.js';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { bareRepositoryPath } from '../../foundation/src/git-identity.js';
import type { ProjectSource } from './source.js';
import { catalogDirectory, definitionPath, projectCatalogPath } from './catalog-paths.js';

export { catalogRoot, definitionPath, projectCatalogPath } from './catalog-paths.js';

export interface Binding {
  component: string;
  activity: string;
}

export interface Project {
  knowledgeRoot?: string;
  documentationDirectories?: string[];
  id: string;
  remote: string;
  contractRegistry: string;
  planTemplate: string;
  developmentCompose?: string;
  bindings?: string;
  delivery?: {
    baseBranch: string;
    protectedBranch: string;
    requiredGates: string[];
    integrationActivity?: Binding;
  };
  director: Binding;
  council: readonly (Binding & { requiresResults?: boolean })[];
  architect?: Binding & { feedbackActivity?: string; selections?: Record<string, string> };
  planner?: Binding;
}

export { operationApplicability } from './catalog-schema.js';
export type Capture = ActivityAuthority;
export type Component = Capture['components'][string];
export type Activity = Component['activities'][string];
interface Definition {
  id: string;
}

export interface Contract {
  id: string;
  owner: string;
  file: string;
  stage: string;
  digest: string;
  acceptedBy?: string;
  acceptedAt?: string;
}

export function readLocks(source: ProjectSource, project: Project) {
  const contracts = read<{ contracts: Contract[] }>(source, project.contractRegistry).contracts;
  verifyLocks(source, contracts);
  return freeze(contracts);
}

export function readProjectIdentity(source: Pick<ProjectSource, 'read'>, remote: string) {
  const project = read<Project>(source, projectCatalogPath);
  if (!project.id || !sameRemote(project.remote, remote))
    throw new Error('Git origin does not match the project remote');
  return project;
}

/** Match the declared identity to the trusted source, excluding embedded credentials. */
function sameRemote(declared: string, actual: string) {
  if (declared !== actual) return false;
  if (bareRepositoryPath(declared)) return true;
  try {
    const remote = new URL(declared);
    return (
      remote.protocol === 'https:' &&
      !remote.username &&
      !remote.password &&
      !remote.search &&
      !remote.hash
    );
  } catch {
    return false;
  }
}

/** Validate component-owned definitions in filename order. */
export function load<T extends Definition>(
  source: Pick<ProjectSource, 'paths' | 'read'>,
  family: string,
  validate?: (value: T) => T,
) {
  const prefix = catalogDirectory(family) + '/';
  const paths = source.paths
    .filter((path) => path.startsWith(prefix) && path.endsWith('.yaml'))
    .sort();
  return Object.freeze(
    Object.fromEntries(
      paths.map((path) => {
        const definition = read<T>(source, path);
        if (path !== definitionPath(family, definition.id))
          throw new Error(`Catalog identity mismatch: ${path}`);
        return [definition.id, validate ? validate(definition) : definition];
      }),
    ),
  );
}

/** Keep captured definitions immutable across resolution and request assembly. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) freeze(entry);
  }
  return value;
}

/** Read an authored mapping from the fixed source, with the path in diagnostics. */
function read<T>(source: Pick<ProjectSource, 'read'>, path: string): T {
  const definition: unknown = parse(source.read(path));
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    throw new Error(`Expected a catalog mapping: ${path}`);
  }
  return freeze(definition) as T;
}

/** Refuse a changed locked file or a lock without admission evidence. */
function verifyLocks(source: ProjectSource, contracts: readonly Contract[]) {
  for (const entry of contracts) {
    if (entry.stage !== 'locked') continue;
    const hash = createHash('sha256').update(source.read(entry.file)).digest('hex');
    if (!entry.acceptedBy || !entry.acceptedAt || hash !== entry.digest) {
      throw new Error(`Invalid locked contract: ${entry.id} (${entry.file})`);
    }
  }
}
