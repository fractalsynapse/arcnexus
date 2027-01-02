import { hostLifetime } from './host-lifetime.js';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { Context } from 'cordis';
import { Client } from 'pg';
import { z } from 'zod';
import { agentPlugin } from '../../../packages/agent/src/index.js';
import { Architecture, architecturePlugin } from '../../../packages/architecture/src/index.js';
import {
  canonicalProjectRemote,
  NativeGitHubMerge,
  type RepositoryMergeBinding,
} from '../../../packages/collaboration/src/index.js';
import { commandsPlugin } from '../../../packages/commands/src/index.js';
import {
  agentAdmissionPlugin,
  WorkflowRequests,
} from '../../../packages/coordination/src/index.js';
import {
  appServerHarnessPlugin,
  managedCodexWorker,
  managedExecutor,
} from '../../../packages/execution/src/app-server.js';
import { openManagedCodex } from './managed-codex.js';
import {
  assertFocusedOverlapAuthority,
  verifyCheckSandbox,
} from '../../../packages/execution/src/index.js';
import { readSecret } from '../../../packages/platform/src/index.js';
import {
  hostedReady,
  runtimeImageSchema,
  isolatedAttemptSchema,
} from '../../../packages/foundation/src/runtime-image.js';
import { teamPlugin } from '../../../packages/team/src/index.js';
import { verifyPlatformDatabase } from '../../db/src/index.js';
import { hostedToolsPlugin, hostedHostPlugin, serveHostedRequests } from './index.js';
import { hostedStagingPublisher } from './staging-publisher.js';
import { configureHostGit } from './github-binding.js';
import { prepareCodexBinding } from './codex-binding.js';

const path = z.string().refine(isAbsolute);
const assignmentSchema = z.strictObject({
  remote: z.string().refine((value) => canonicalProjectRemote(value) === value),
  directory: path,
  localExploration: z.literal(true).optional(),
  isolatedAttempt: isolatedAttemptSchema.optional(),
  storage: path,
  runtime: runtimeImageSchema,
  githubAppId: z.string().min(1).optional(),
  request: z.uuid(),
  parallel: z.boolean().optional(),
  revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
});

function assignedProject() {
  const file = process.env.ARC_HOST_ASSIGNMENT_FILE;
  const secret = process.env.ARC_HOST_DATABASE_URL_FILE;
  const worker = process.env.ARC_HOST_WORKER;
  if (process.env.ARC_ISOLATED_REVIEW !== '1' || !file || !secret || !worker)
    throw new Error('Hosted execution requires a trusted isolated assignment');
  const assignment = assignmentSchema.parse(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  const captured = new Architecture().capture(assignment.directory);
  const source = captured.source;
  if (source.remote !== assignment.remote || source.revision !== assignment.revision)
    throw new Error('Hosted checkout differs from its captured assignment');
  return {
    ...assignment,
    worker,
    binding: captured.project.bindings,
    target: captured.project.delivery?.baseBranch,
    isolatedDeploymentApproval: captured.project.isolatedDeploymentApproval,
    publisher: hostedStagingPublisher(assignment.request, worker),
    connectionString: readSecret(secret),
  };
}

async function main() {
  if (process.getuid?.() === 0)
    throw new Error('The execution Host must run as a dedicated non-root user');
  const project = assignedProject();
  const merge = await project.publisher?.verify(project.remote, project.target);
  const assignment = { ...project, merge };
  verifyCheckSandbox(assignment.storage);
  prepareCodexBinding(assignment.directory, assignment.binding);
  const binding = trustedManagedBinding();
  const managed = await openManagedCodex(binding, assignment.directory);
  try {
    const capacity = new Context();
    await capacity.use(agentAdmissionPlugin(assignment));
    const harness = appServerHarnessPlugin(
      managed.connection,
      binding.environment,
      managedCodexWorker.tools,
      capacity.agentAdmission,
    );
    await serve(assignment, harness, managed.connection.signal);
  } finally {
    await managed.close();
  }
}

function trustedManagedBinding() {
  const encoded = process.env.ARC_HOST_MANAGED_CODEX;
  if (!encoded) throw new Error('Hosted execution requires a trusted managed Codex broker');
  return managedExecutor.parse(JSON.parse(encoded));
}

type HostAssignment = ReturnType<typeof assignedProject> & { merge?: RepositoryMergeBinding };

async function hostServices(
  database: Client,
  assignment: HostAssignment,
  managed: ReturnType<typeof appServerHarnessPlugin>,
) {
  const context = new Context();
  for (const dependency of [teamPlugin, architecturePlugin, agentPlugin, managed])
    await context.use(dependency);
  await context.use(hostedToolsPlugin(database, assignment));
  return context;
}

async function hostContext(
  database: Client,
  assignment: HostAssignment,
  requests: WorkflowRequests,
  managed: ReturnType<typeof appServerHarnessPlugin>,
) {
  const context = await hostServices(database, assignment, managed);
  await mountAssignment(context, assignment, requests);
  const { publisher } = assignment;
  await context.use(commandsPlugin);
  return { commands: context.commands, publisher };
}

/** Bind the staged write and admitted adapter to a publisher-authorized assignment. */
function stagingPublisherBinding(
  { parallel, merge, publisher }: HostAssignment,
  exclusive: boolean,
) {
  if ((!parallel && !exclusive) || !publisher) return;
  const { observe, stage: stagingPublisher } = publisher;
  const stagingMerge =
    merge?.adapter === 'github-pr'
      ? (git: ConstructorParameters<typeof NativeGitHubMerge>[0]) =>
          new NativeGitHubMerge(git, merge, observe)
      : undefined;
  return { stagingPublisher, stagingMerge };
}

async function serve(
  assignment: HostAssignment,
  harness: ReturnType<typeof appServerHarnessPlugin>,
  managed: AbortSignal,
) {
  const database = new Client({ connectionString: assignment.connectionString });
  await database.connect();
  const lifetime = hostLifetime(managed);
  try {
    await verifyPlatformDatabase(database);
    await assertFocusedOverlapAuthority({
      project: assignment.remote,
      directory: assignment.directory,
      revision: assignment.revision,
      request: assignment.request,
      approval: assignment.isolatedDeploymentApproval,
      database,
    });
    const requests = new WorkflowRequests(database);
    // Docker starts a new init only after the previous init for this assigned container stopped.
    if (process.pid === 1)
      await requests.recover(assignment, (worker) => worker === assignment.worker);
    await runHostLoop(database, assignment, requests, harness, lifetime.signal);
  } finally {
    lifetime.close();
    await database.end();
  }
}

/** Start only after native services are composed, retaining the exact publisher capability. */
async function runHostLoop(
  database: Client,
  assignment: HostAssignment,
  requests: WorkflowRequests,
  harness: ReturnType<typeof appServerHarnessPlugin>,
  signal: AbortSignal,
) {
  const { commands, publisher } = await hostContext(database, assignment, requests, harness);
  const contributorPublication = Boolean(publisher && assignment.parallel);
  console.log(hostedReady);
  await serveHostedRequests(
    requests,
    commands,
    {
      ...assignment,
      contributorPublication,
      yieldTarget: () => {
        try {
          const target = z
            .uuid()
            .safeParse(readFileSync(join(assignment.storage, 'yield-for'), 'utf8'));
          return target.success ? target.data : undefined;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      },
    },
    signal,
  );
}

await main();

async function mountAssignment(
  context: Context,
  assignment: HostAssignment,
  requests: WorkflowRequests,
) {
  const { remote, storage, worker, runtime, connectionString, request, publisher } = assignment;
  const exclusivePublication = Boolean(
    publisher && !assignment.parallel && (await requests.protectsExclusivePublication(assignment)),
  );
  await context.use(
    hostedHostPlugin(storage, {
      project: remote,
      worker,
      runtime,
      connectionString,
      harness: 'app-server',
      ...((assignment.parallel || exclusivePublication) && { request }),
      exclusivePublication,
      github: configureHostGit(assignment.directory, remote, Boolean(assignment.githubAppId)),
      ...stagingPublisherBinding(assignment, exclusivePublication),
      workCheckpoint: publisher?.work,
      assignedReceipt: request,
    }),
  );
}
