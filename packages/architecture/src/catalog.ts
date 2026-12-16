import type { z } from 'zod';
import { definitionSchemas, historicalComponent, projectChecks } from './catalog-schema.js';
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
  bindings?: string;
  delivery?: {
    baseBranch: string;
    protectedBranch: string;
    requiredGates: string[];
    integrationActivity?: Binding;
  };
  checks?: z.infer<typeof projectChecks>;
  director: Binding;
  verifier: Binding;
  architect?: Binding & { feedbackActivity?: string };
  planner?: Binding;
}

export {
  operationApplicability,
  type ParameterValue,
  type OperationBinding,
  type OperationParameter,
} from './catalog-schema.js';

export type Component =
  z.infer<typeof definitionSchemas.components> | z.infer<typeof historicalComponent>;
export type Activity = Component['activities'][string];
type Role = z.infer<typeof definitionSchemas.roles>;
type Profile = z.infer<(typeof definitionSchemas)['execution-profiles']>;
type Operation = z.infer<typeof definitionSchemas.operations>;
type Standard = z.infer<typeof definitionSchemas.standards>;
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

export interface Capture {
  readonly source: ProjectSource;
  readonly project: Readonly<Project>;
  readonly components: Readonly<Record<string, Component>>;
  readonly roles: Readonly<Record<string, Role>>;
  readonly profiles: Readonly<Record<string, Profile>>;
  readonly operations: Readonly<Record<string, Operation>>;
  readonly standards: Readonly<Record<string, Standard>>;
  readonly contracts: readonly Contract[];
}

/** Read project authority and verify accepted contract bytes at the same revision. */
export function captureProject(source: ProjectSource): Capture {
  const project = readProject(source, source.remote);
  const contracts = readLocks(source, project);
  return Object.freeze({
    source,
    project,
    contracts,
    components: load<Component>(source, 'components', capturedComponent),
    roles: load<Role>(source, 'roles'),
    profiles: load<Profile>(source, 'execution-profiles'),
    operations: load<Operation>(source, 'operations'),
    standards: load<Standard>(source, 'standards'),
  });
}

export function readLocks(source: ProjectSource, project: Project) {
  const contracts = read<{ contracts: Contract[] }>(source, project.contractRegistry).contracts;
  verifyLocks(source, contracts);
  return freeze(contracts);
}

/** Apply the live schema whenever activity flow is present, with a separate older read path. */
function capturedComponent(value: Component) {
  return freeze(
    Object.hasOwn(value, 'activityFlow')
      ? definitionSchemas.components.parse(value)
      : historicalComponent.parse(value),
  );
}

/** Read project identity consistently for committed capture and candidate inspection. */
export function readProject(source: Pick<ProjectSource, 'read'>, remote: string): Project {
  const project = readProjectIdentity(source, remote);
  if (project.checks !== undefined) projectChecks.parse(project.checks);
  return project;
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
