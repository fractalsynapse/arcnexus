import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Context } from 'cordis';
import { Client } from 'pg';
import { z } from 'zod';
import { agentPlugin } from '../../../packages/agent/src/index.js';
import { Architecture, architecturePlugin } from '../../../packages/architecture/src/index.js';
import { commandsPlugin } from '../../../packages/commands/src/index.js';
import { WorkflowRequests } from '../../../packages/coordination/src/index.js';
import {
  appServerHarnessPlugin,
  managedCodexWorker,
  managedExecutor,
} from '../../../packages/execution/src/app-server.js';
import { openManagedCodex } from './managed-codex.js';
import { verifyCheckSandbox } from '../../../packages/execution/src/index.js';
import { readSecret } from '../../../packages/platform/src/index.js';
import { hostedReady, runtimeImageSchema } from '../../../packages/foundation/src/runtime-image.js';
import { teamPlugin } from '../../../packages/team/src/index.js';
import { verifyPlatformDatabase } from '../../db/src/index.js';
import { hostedHostPlugin, serveHostedRequests } from './index.js';
import { hostedStagingPublisher } from './staging-publisher.js';
import { configureGitHub } from './github-binding.js';
import { prepareCodexBinding } from './codex-binding.js';

const path = z.string().refine(isAbsolute);
const assignmentSchema = z
  .strictObject({
    remote: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/),
    directory: path,
    storage: path,
    runtime: runtimeImageSchema,
    githubAppId: z.string().min(1).optional(),
    request: z.uuid().optional(),
    parallel: z.boolean().optional(),
    revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  })
  .refine(({ request, parallel }) => !parallel || request !== undefined);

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
    connectionString: readSecret(secret),
  };
}

async function main() {
  if (process.getuid?.() === 0)
    throw new Error('The execution Host must run as a dedicated non-root user');
  const assignment = assignedProject();
  verifyCheckSandbox(assignment.storage);
  prepareCodexBinding(assignment.directory, assignment.binding);
  const binding = trustedManagedBinding(assignment);
  const managed = binding && (await openManagedCodex(binding, assignment.directory));
  try {
    const harness =
      managed && binding
        ? appServerHarnessPlugin(managed.connection, binding.environment, managedCodexWorker.tools)
        : undefined;
    await serve(assignment, harness, managed?.connection.signal);
  } finally {
    await managed?.close();
  }
}

function trustedManagedBinding(assignment: ReturnType<typeof assignedProject>) {
  const encoded = process.env.ARC_HOST_MANAGED_CODEX;
  if (!encoded) return;
  if (!assignment.request) throw new Error('Managed Codex requires an exact receipt');
  return managedExecutor.parse(JSON.parse(encoded));
}

async function hostContext(
  assignment: ReturnType<typeof assignedProject>,
  requests: WorkflowRequests,
  managed?: ReturnType<typeof appServerHarnessPlugin>,
) {
  const context = new Context();
  for (const dependency of [teamPlugin, architecturePlugin, agentPlugin])
    await context.use(dependency);
  if (managed) await context.use(managed);
  const { remote, storage, worker, runtime, connectionString, request } = assignment;
  const { publisher, exclusivePublication } = await publicationBinding(assignment, requests);
  await context.use(
    hostedHostPlugin(storage, {
      project: remote,
      worker,
      runtime,
      connectionString,
      ...(managed && { harness: 'app-server' as const }),
      ...((assignment.parallel || exclusivePublication) && { request }),
      exclusivePublication,
      github: assignment.githubAppId ? configureGitHub(assignment.directory, remote) : undefined,
      stagingPublisher:
        assignment.parallel || exclusivePublication ? publisher || undefined : undefined,
    }),
  );
  await context.use(commandsPlugin);
  return { commands: context.commands, publisher };
}

async function publicationBinding(
  assignment: ReturnType<typeof assignedProject>,
  requests: WorkflowRequests,
) {
  const { request, worker, parallel } = assignment;
  const publisher = request && hostedStagingPublisher(request, worker);
  const exclusivePublication = Boolean(
    publisher && !parallel && (await requests.protectsExclusivePublication(assignment)),
  );
  return { publisher, exclusivePublication };
}

async function serve(
  assignment: ReturnType<typeof assignedProject>,
  harness?: ReturnType<typeof appServerHarnessPlugin>,
  managed?: AbortSignal,
) {
  const database = new Client({ connectionString: assignment.connectionString });
  await database.connect();
  const controller = new AbortController();
  const stop = () => controller.abort(new Error('Hosted worker stopping'));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await verifyPlatformDatabase(database);
    const requests = new WorkflowRequests(database);
    // Docker starts a new init only after the previous init for this assigned container stopped.
    if (process.pid === 1)
      await requests.recover(assignment, (worker) => worker === assignment.worker);
    const signal = managed ? AbortSignal.any([managed, controller.signal]) : controller.signal;
    await runHostLoop(assignment, requests, harness, signal);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await database.end();
  }
}

/** Start only after native services are composed, retaining the exact publisher capability. */
async function runHostLoop(
  assignment: ReturnType<typeof assignedProject>,
  requests: WorkflowRequests,
  harness: ReturnType<typeof appServerHarnessPlugin> | undefined,
  signal: AbortSignal,
) {
  const { commands, publisher } = await hostContext(assignment, requests, harness);
  const contributorPublication = Boolean(publisher && assignment.parallel);
  console.log(hostedReady);
  await serveHostedRequests(requests, commands, { ...assignment, contributorPublication }, signal);
}

await main();
