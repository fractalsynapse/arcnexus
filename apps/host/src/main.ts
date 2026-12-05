import { Context } from 'cordis';
import { Client } from 'pg';
import { agentPlugin } from '../../../packages/agent/src/index.js';
import { architecturePlugin } from '../../../packages/architecture/src/index.js';
import { NativeGitHubMerge } from '../../../packages/collaboration/src/index.js';
import { commandsPlugin } from '../../../packages/commands/src/index.js';
import { WorkflowRequests } from '../../../packages/coordination/src/index.js';
import {
  appServerHarnessPlugin,
  managedCodexWorker,
} from '../../../packages/execution/src/app-server.js';
import { hostedReady } from '../../../packages/foundation/src/runtime-image.js';
import { teamPlugin } from '../../../packages/team/src/index.js';
import { verifyPlatformDatabase } from '../../db/src/index.js';
import { hostedHostPlugin, serveHostedRequests } from './index.js';
import { configureHostGit } from './github-binding.js';
import { openAssignedHost, type HostAssignment } from './startup.js';

async function hostContext(
  assignment: HostAssignment,
  requests: WorkflowRequests,
  managed: ReturnType<typeof appServerHarnessPlugin>,
) {
  const context = new Context();
  for (const dependency of [teamPlugin, architecturePlugin, agentPlugin, managed])
    await context.use(dependency);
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
      testStackSocket: process.env.ARC_HOST_TEST_STACK_SOCKET,
    }),
  );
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
    const signal = AbortSignal.any([managed, controller.signal]);
    await runHostLoop(assignment, requests, harness, signal);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await database.end();
  }
}

/** Start only after native services are composed, retaining the exact publisher capability. */
async function runHostLoop(
  assignment: HostAssignment,
  requests: WorkflowRequests,
  harness: ReturnType<typeof appServerHarnessPlugin>,
  signal: AbortSignal,
) {
  const { commands, publisher } = await hostContext(assignment, requests, harness);
  const contributorPublication = Boolean(publisher && assignment.parallel);
  console.log(hostedReady);
  await serveHostedRequests(requests, commands, { ...assignment, contributorPublication }, signal);
}

const { assignment, binding, managed } = await openAssignedHost();
try {
  const harness = appServerHarnessPlugin(
    managed.connection,
    binding.environment,
    managedCodexWorker.tools,
  );
  await serve(assignment, harness, managed.connection.signal);
} finally {
  await managed.close();
}
