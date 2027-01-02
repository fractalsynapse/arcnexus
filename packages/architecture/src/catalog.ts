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

export interface ExperimentDApproval {
  paths: string[];
  baseline: string;
  digests: Record<string, string>;
  architect: string;
  approval: string;
  expires?: string;
}

export interface IsolatedDeploymentApproval {
  architect: string;
  approval: string;
  deployment: string;
  baseline: string;
  engineeringDelivery: {
    execution: string;
    candidate: string;
  };
}

export interface ScriptAuthorship {
  owner: string;
  paths: string[];
}

export interface Project {
  experimentDApproval?: ExperimentDApproval;
  isolatedDeploymentApproval?: IsolatedDeploymentApproval;
  scriptAuthorship?: ScriptAuthorship;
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
  validateExperimentDApproval(project.experimentDApproval);
  validateIsolatedDeploymentApproval(project.isolatedDeploymentApproval);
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

/** Validate the recorded architect pre-approval used by timed Experiment D submissions. */
export function validateExperimentDApproval(record: ExperimentDApproval | undefined) {
  if (!record) return;
  if (!record.paths.length || record.paths.some((path) => !path.startsWith('.arc/architecture/')))
    throw new Error('Experiment D pre-approval requires exact architecture paths');
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(record.baseline))
    throw new Error('Experiment D pre-approval requires a baseline revision');
  if (
    !Object.keys(record.digests).length ||
    Object.keys(record.digests).some(
      (path) => !record.paths.includes(path) || !/^[0-9a-f]{64}$/.test(record.digests[path]!),
    )
  )
    throw new Error('Experiment D pre-approval requires recorded digests for every approved path');
  if (!record.architect.trim() || !record.approval.trim())
    throw new Error('Experiment D pre-approval requires architect identity and approval reference');
  if (
    'expires' in record &&
    record.expires !== undefined &&
    Number.isNaN(Date.parse(record.expires))
  )
    throw new Error('Experiment D pre-approval expiry must be a timestamp');
}

/** Validate the recorded architect approval for focused work alongside a background Refine. */
export function validateIsolatedDeploymentApproval(record: IsolatedDeploymentApproval | undefined) {
  if (!record) return;
  if (!record.architect.trim() || !record.approval.trim())
    throw new Error(
      'Isolated deployment approval requires architect identity and approval reference',
    );
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(record.deployment))
    throw new Error('Isolated deployment approval requires a deployment identity');
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(record.baseline))
    throw new Error('Isolated deployment approval requires a baseline revision');
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(record.engineeringDelivery.execution))
    throw new Error('Isolated deployment approval requires an engineering delivery execution');
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(record.engineeringDelivery.candidate))
    throw new Error('Isolated deployment approval requires an engineering delivery candidate');
}
