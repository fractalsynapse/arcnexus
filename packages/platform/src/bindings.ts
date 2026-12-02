import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { z } from 'zod';
import {
  Architecture,
  openProject,
  projectCatalogPath,
  ProjectRevisionUnavailable,
} from '../../architecture/src/index.js';
import {
  boundBranchHead,
  bareRepositoryPath,
  githubAppReadToken,
  managedRepository,
  verifyBoundCommit,
} from '../../collaboration/src/index.js';
import { stagingRecoveryDeployment } from '../../coordination/src/index.js';
import { readSecret } from './database.js';
import { importSchema } from '../../catalog/src/index.js';

const id = z.string().min(1);
const absoluteSecret = z.string().startsWith('/');
const evidenceRoots = z.union([absoluteSecret, z.array(absoluteSecret).nonempty()]);
const githubBinding = z.union([
  z.strictObject({ id, tokenFile: absoluteSecret }),
  z.strictObject({ id, appId: z.string().min(1), privateKeyFile: absoluteSecret }),
]);

const configuration = z.strictObject({
  operator: z.string().min(1),
  projects: z.array(
    z
      .strictObject({
        directory: z.string().min(1),
        remote: importSchema.shape.remote,
        hosted: z.boolean().optional(),
        managed: z.boolean().optional(),
        provider: z.uuid().optional(),
        evidence: evidenceRoots.optional(),
        github: githubBinding.optional(),
        contributorMaintainer: id.optional(),
        stagingRecovery: stagingRecoveryDeployment.optional(),
      })
      .refine(
        ({ remote, github }) => !github || !bareRepositoryPath(remote),
        'A bare Git binding cannot use a GitHub credential',
      ),
  ),
});

export function bindings(file: string) {
  const config = configuration.parse(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  const projects = new Map(config.projects.map((project) => [project.remote, project]));
  if (projects.size !== config.projects.length) throw new Error('Duplicate project binding');
  const architecture = new Architecture();
  return {
    operator: config.operator,
    verify: (remote: string, reference?: string, currentRevision?: string) =>
      verifyProject(architecture, projects.get(remote), reference, currentRevision),
    evidence: (remote: string) => projects.get(remote)?.evidence,
    stagingRecovery: (remote: string) => projects.get(remote)?.stagingRecovery,
    contributorMaintainer: (remote: string) => projects.get(remote)?.contributorMaintainer,
    hosted: (remote: string) => projects.get(remote)?.hosted === true,
    provider: (remote: string) => projects.get(remote)?.provider,
    assigned(provider: string) {
      return config.projects
        .filter(({ provider: owner, hosted }) => hosted && owner === provider)
        .map(({ remote }) => remote);
    },
    capture: (remote: string, revision?: string) =>
      readCapturedRevision(architecture, projects.get(remote), revision),
    stagingHead: (remote: string, baseline: string) =>
      stagingHead(architecture, projects.get(remote), baseline),
  };
}

async function stagingHead(
  architecture: Architecture,
  project: ProjectBinding | undefined,
  baseline: string,
) {
  if (!project) return;
  const branch = deliveryBranch(await readCapturedRevision(architecture, project, baseline));
  if (!branch) return;
  const { remote, directory, github } = project;
  const token = github && (await repositoryToken(remote, github));
  return boundBranchHead({ directory, remote, token }, branch);
}

function deliveryBranch(capture?: ReturnType<Architecture['resolve']>) {
  const delivery = capture?.project.delivery;
  const branch = delivery?.baseBranch;
  if (branch && branch !== 'main' && branch !== delivery?.protectedBranch) return branch;
}

/** Resolve a scoped pin locally or retain that exact commit in the managed checkout. */
async function readCapturedRevision(
  architecture: Architecture,
  project?: ProjectBinding,
  revision?: string,
) {
  try {
    return captureBinding(architecture, project, revision);
  } catch (error) {
    if (!project?.managed || !revision || !(error instanceof ProjectRevisionUnavailable))
      throw error;
    const { remote, directory, github } = project;
    const token = github && (await repositoryToken(remote, github));
    try {
      await managedRepository({ remote, directory, token, revision });
    } catch (fetchError) {
      // API and MCP can request the same missing pin while Git is publishing its ref.
      try {
        return captureBinding(architecture, project, revision);
      } catch {
        throw fetchError;
      }
    }
    return captureBinding(architecture, project, revision);
  }
}

function captureBinding(architecture: Architecture, project?: ProjectBinding, revision?: string) {
  if (!project) return undefined;
  const source = openProject(project.directory, revision);
  if (source.remote !== project.remote) throw new Error('Bound project remote changed');
  if (!source.paths.includes(projectCatalogPath))
    throw new Error('Project setup requires the ArcNexus catalog: ' + projectCatalogPath);
  return architecture.resolve(source);
}

function privateCredential(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o077 || realpathSync(file) !== file)
    throw new Error('GitHub credential requires a private mounted file');
  return readSecret(file);
}

type ProjectBinding = z.output<typeof configuration>['projects'][number];

async function verifyProject(
  architecture: Architecture,
  project?: ProjectBinding,
  reference?: string,
  currentRevision?: string,
) {
  if (!project) throw new Error('Repository is not bound for isolated review');
  const { remote, directory, github, managed } = project;
  if (reference !== undefined && github?.id !== reference)
    throw new Error('Repository provider binding unavailable');
  const token = github && (await repositoryToken(remote, github));
  const current = currentRevision
    ? await readCapturedRevision(architecture, project, currentRevision)
    : undefined;
  const branch = deliveryBranch(current);
  const binding = { directory, remote, token };
  const head = branch && (await boundBranchHead(binding, branch));
  if (branch && !head) throw new Error('Project delivery branch unavailable');
  const capture = head
    ? await readCapturedRevision(architecture, project, head)
    : captureBinding(architecture, project, managed ? await managedRepository(binding) : undefined);
  const { source } = capture!;
  if (token) await verifyBoundCommit(remote, source.revision, { token });
  return { revision: source.revision, credential: github?.id };
}

async function repositoryToken(remote: string, binding: z.output<typeof githubBinding>) {
  if ('tokenFile' in binding) return privateCredential(binding.tokenFile);
  return githubAppReadToken(remote, {
    appId: binding.appId,
    privateKey: privateCredential(binding.privateKeyFile),
  });
}
