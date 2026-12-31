import {
  bareRepositoryPath,
  directBareRepository,
} from '../../../packages/collaboration/src/index.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { textDigest } from '../../../packages/foundation/src/index.js';
import { hostAssignmentSchema, type HostAssignment } from './host-assignment.js';
import { docker, dockerWithDiagnostics, verifyHostImage } from './docker-host-image.js';
import { hostPolicyIdentity, matchesHostPolicy, withHostPolicy } from './host-policy.js';
import { provisionHostCheckout, regularPath } from './host-workspace.js';
import { retainManagedFailure, waitForHost } from './host-readiness.js';
import { managedCodexWorker as endpoint } from '../../../packages/execution/src/app-server.js';
import type { ManagedWorkers } from './managed-workers.js';
import { TestStackRuntime } from './test-stack-runtime.js';
import { testStackSocketName } from '../../../packages/execution/src/test-stack-protocol.js';

export const checkout = '/var/lib/arcnexus/repository';
export const storage = '/var/lib/arcnexus/state';
const assignment = '/run/arcnexus/assignment.json';
const database = '/run/arcnexus/database';
const githubKey = '/run/arcnexus/github-app.pem';
const publisherToken = '/run/arcnexus/staging-publisher-token';

function verifyCheckout(config: HostAssignment) {
  regularPath(config.checkout, true);
  const git = (...args: string[]) =>
    execFileSync('/usr/bin/git', args, {
      cwd: config.checkout,
      encoding: 'utf8',
      maxBuffer: Infinity,
    }).trim();
  if (
    git('config', '--get', 'remote.origin.url') !== config.remote ||
    git('rev-parse', 'HEAD') !== config.revision
  )
    throw new Error('The managed checkout differs from its captured project binding');
}

function prepare(config: HostAssignment) {
  mkdirSync(config.storage, { recursive: true, mode: 0o700 });
  regularPath(config.storage, true);
  if (regularPath(config.database, false).mode & 0o077)
    throw new Error('Hosted database credential must be private');
  provisionHostCheckout(config, (directory) => regularPath(directory, true));
  verifyCheckout(config);
  if (config.github && regularPath(config.github.privateKeyFile, false).mode & 0o077)
    throw new Error('Hosted GitHub App credential must be private');
  if (config.stagingPublisher && regularPath(config.stagingPublisher.tokenFile, false).mode & 0o077)
    throw new Error('Hosted staging publisher token must be private');
  return writeAssignment(config);
}

/** Persist the credential reference and exact source and runtime across Host replacement. */
function writeAssignment(config: HostAssignment) {
  const runtime = { image: config.image.approvedImage, base: config.image.base };
  const value = JSON.stringify(assignmentBody(config, runtime));
  const file = join(config.storage, 'host-assignment-' + textDigest(value) + '.json');
  try {
    writeFileSync(file, value, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    regularPath(file, false);
    if (readFileSync(file, 'utf8') !== value)
      throw new Error('The prior Host assignment differs', { cause: error });
  }
  return file;
}

function assignmentBody(config: HostAssignment, runtime: { image: string; base: string }) {
  return {
    localExploration: config.localExploration,
    isolatedAttempt: config.isolatedAttempt,
    remote: config.remote,
    revision: config.revision,
    directory: checkout,
    storage: mountedStorage(config),
    runtime,
    postgresqlImage: config.postgresqlImage,
    githubAppId: config.github?.appId,
    request: config.request,
    parallel: config.parallel,
  };
}

function mountedStorage(config: HostAssignment) {
  return join(storage, config.request);
}

function mount(source: string, target: string, readOnly = false) {
  return [
    '--mount',
    'type=bind,source=' + source + ',target=' + target + (readOnly ? ',readonly' : ''),
  ];
}

function containerArguments(
  config: HostAssignment,
  file: string,
  name: string,
  binding: string,
  provider: string,
) {
  return [
    '--name',
    name,
    '--network',
    config.network,
    ...(config.egress ? ['--network', 'name=' + config.egress + ',gw-priority=1'] : []),
    '--label',
    'io.arcnexus.assignment=' + binding,
    '--label',
    'io.arcnexus.project=' + config.project,
    '--label',
    'io.arcnexus.request=' + config.request,
    '--label',
    'io.arcnexus.provider=' + provider,
    ...containerEnvironment(config, name),
    ...hostMounts(config, file),
  ];
}

function hostMounts(config: HostAssignment, file: string) {
  return [
    ...mount(config.checkout, checkout),
    ...mount(config.storage, mountedStorage(config)),
    ...mount(config.database, database, true),
    ...mount(file, assignment, true),
    ...(config.github ? mount(config.github.privateKeyFile, githubKey, true) : []),
    ...dockerAccess(),
    ...bareRepositoryMount(config),
  ];
}

function dockerAccess() {
  const socket = '/var/run/docker.sock';
  if (!existsSync(socket)) return [];
  const plugins = '/usr/libexec/docker/cli-plugins';
  return [
    '--group-add',
    String(statSync(socket).gid),
    ...mount(socket, socket, true),
    ...mount('/usr/bin/docker', '/usr/bin/docker', true),
    ...(existsSync(plugins) ? mount(plugins, plugins, true) : []),
  ];
}

function bareRepositoryMount(config: HostAssignment) {
  if (!bareRepositoryPath(config.remote)) return [];
  const directory = directBareRepository(config.remote);
  if (!directory || directory.includes(',') || !config.stagingPublisher)
    throw new Error('A hosted bare repository requires a direct read mount and trusted publisher');
  const reserved = ['/app', '/run/arcnexus', storage, checkout];
  if (
    reserved.some(
      (path) =>
        directory === path || directory.startsWith(path + '/') || path.startsWith(directory + '/'),
    )
  )
    throw new Error('The bare repository mount overlaps Host runtime paths');
  return mount(config.localExploration ? config.source! : directory, directory, true);
}

function containerEnvironment(config: HostAssignment, name: string) {
  return [
    '--env',
    'ARC_ISOLATED_REVIEW=1',
    '--env',
    'ARC_HOST_WORKER=' + name,
    '--env',
    'ARC_HOST_ASSIGNMENT_FILE=' + assignment,
    '--env',
    'ARC_HOST_DATABASE_URL_FILE=' + database,
    '--env',
    'DOCKER_HOST=unix:///var/run/docker.sock',
    ...publisherEnvironment(config.stagingPublisher),
  ];
}

function publisherEnvironment(publisher: HostAssignment['stagingPublisher']) {
  if (!publisher) return [];
  return [
    '--env',
    'ARC_HOST_STAGING_PUBLISHER_URL=' + publisher.url,
    '--env',
    'ARC_HOST_STAGING_PUBLISHER_TOKEN_FILE=' + publisherToken,
    ...mount(publisher.tokenFile, publisherToken, true),
  ];
}

async function existingHost(name: string) {
  const running = await docker(
    'container',
    'ls',
    '-a',
    '--filter',
    'name=^/' + name + '$',
    '--format',
    '{{.ID}}',
  );
  if (!running.trim()) return undefined;
  return (await inspectHosts([name]))[0];
}

async function inspectHosts(ids: string[]) {
  if (!ids.length) return [];
  return JSON.parse(await docker('container', 'inspect', ...ids)) as Array<
    {
      Id: string;
      Image: string;
      Config: { Labels: Record<string, string> };
      State: { Running: boolean; ExitCode: number; Status: string };
    } & Parameters<typeof matchesHostPolicy>[0]
  >;
}

/** Count actual active and unsettled workers for this admitted provider. */
export async function occupiedProviderHosts(provider: string) {
  const output = await docker(
    'container',
    'ls',
    '-aq',
    '--filter',
    'label=io.arcnexus.provider=' + provider,
  );
  const hosts = await inspectHosts(output.trim().split(/\s+/).filter(Boolean));
  return hosts
    .filter((host) => host.State.Running || !releasedHost(host))
    .map((host) => ({
      id: host.Id,
      running: host.State.Running,
    }));
}

/** Reserve the continuation only after the original worker has safely relinquished its receipt. */
export async function availableManagedHost(
  provider: string,
  request: string,
  project: string,
  recoveryRevision?: string,
) {
  const host = await existingHost(managedHostName(provider, request, recoveryRevision));
  const settled = !recoveryRevision || (await priorHostReleased(provider, request, project));
  return {
    available: settled && (!host || host.Config.Labels['io.arcnexus.project'] === project),
    existing: host?.Id,
  };
}

/** A recovery container has a distinct scope while stopped prior diagnostics stay available. */
function managedHostName(provider: string, request: string, recoveryRevision?: string) {
  return (
    'arcnexus-managed-' +
    textDigest(
      JSON.stringify(
        recoveryRevision ? [provider, request, recoveryRevision] : [provider, request],
      ),
    )
  );
}

async function priorHostReleased(provider: string, request: string, project: string) {
  const prior = await existingHost(managedHostName(provider, request));
  const labels = prior?.Config.Labels;
  return (
    !prior ||
    (releasedHost(prior) &&
      matchesHostPolicy(prior) &&
      labels?.['io.arcnexus.provider'] === provider &&
      labels['io.arcnexus.request'] === request &&
      labels['io.arcnexus.project'] === project)
  );
}

function releasedHost(host: NonNullable<Awaited<ReturnType<typeof existingHost>>>) {
  return (
    host.State.Status === 'exited' &&
    host.State.ExitCode === 0 &&
    !!host.Config.Labels['io.arcnexus.assignment']
  );
}

/** Use request-specific mounts while retaining the evidence path inside the shared root. */
function scopedHost(config: HostAssignment): HostAssignment {
  if (
    config.localExploration &&
    (!config.source ||
      !directBareRepository(pathToFileURL(config.source).href, config.source) ||
      dirname(config.source) !== dirname(config.storage) ||
      dirname(config.checkout) !== dirname(config.storage))
  )
    throw new Error('Local exploration requires a disposable bare source and private publisher');
  mkdirSync(config.storage, { recursive: true, mode: 0o700 });
  regularPath(config.storage, true);
  return {
    ...config,
    source: config.source ?? config.checkout,
    checkout: config.checkout + '-' + config.request,
    storage: join(config.storage, config.request),
  };
}

/** Start or reconcile only the locally approved private Host for this captured assignment. */
export async function startHost(input: unknown, provider: string, workers: ManagedWorkers) {
  const config = scopedHost(hostAssignmentSchema.parse(input));
  await verifyDataNetwork(config.network);
  if (config.egress) await verifyEgress(config.egress);
  const image = await verifyHostImage(config.image);
  const file = prepare(config);
  const binding = textDigest(JSON.stringify([config, hostPolicyIdentity]));
  return startManagedHost(config, image, file, binding, provider, workers, config.request);
}

/** Restart only the exact receipt whose former broker is no longer available. */
async function startManagedHost(
  config: HostAssignment,
  image: string,
  file: string,
  binding: string,
  provider: string,
  workers: ManagedWorkers,
  request: string,
) {
  const revision = config.stagingRecovery ? config.revision : undefined;
  if (revision && !(await priorHostReleased(provider, request, config.project)))
    throw new Error('The original Host has not safely released this staging recovery receipt');
  const name = managedHostName(provider, request, revision);
  const existing = await existingHost(name);
  if (existing) {
    const action = retainedHostAction(existing, image, binding, config, provider);
    if (action === 'replace-released') await retainReleasedHost(existing.Id, config.storage);
    if (existing.State.Running && workers.get(name)) {
      await waitForHost(existing.Id);
      return { id: existing.Id, name, alreadyRunning: true };
    }
    if (existing.State.Running) await docker('stop', existing.Id);
    await docker('container', 'rm', existing.Id);
    await workers.exited(existing.Id);
  }
  return bootManagedHost(config, image, file, name, binding, provider, workers);
}

type RetainedHost = NonNullable<Awaited<ReturnType<typeof existingHost>>>;

/** Reuse only exact bindings, or retire a cleanly released worker that still owns this scope. */
export function retainedHostAction(
  host: RetainedHost,
  image: string,
  binding: string,
  config: Pick<HostAssignment, 'request' | 'project'>,
  provider: string,
) {
  const labels = host.Config.Labels;
  if (
    labels['io.arcnexus.request'] !== config.request ||
    labels['io.arcnexus.project'] !== config.project ||
    labels['io.arcnexus.provider'] !== provider
  )
    throw new Error('Managed Host differs from its retained receipt scope');
  if (
    matchesHostPolicy(host) &&
    host.Image === image &&
    labels['io.arcnexus.assignment'] === binding
  )
    return 'reuse';
  if (releasedHost(host)) return 'replace-released';
  throw new Error('Managed Host differs from its retained receipt');
}

/** Keep the prior worker's diagnostics before removing its cleanly exited container. */
async function retainReleasedHost(id: string, storage: string) {
  const path = join(storage, 'released-host-' + id + '.log');
  const { stdout, stderr } = await dockerWithDiagnostics('logs', id);
  const logs = stdout + stderr;
  try {
    writeFileSync(path, logs, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    regularPath(path, false);
    if (readFileSync(path, 'utf8') !== logs)
      throw new Error('The prior released Host diagnostics differ', { cause: error });
  }
}

/** Provision only a pre-authorized worker and connect its executor before admitting a command. */
async function bootManagedHost(
  config: HostAssignment,
  image: string,
  file: string,
  name: string,
  binding: string,
  provider: string,
  workers: ManagedWorkers,
) {
  const lease = await allocateWorker(config, name, workers);
  const args = containerArguments(config, file, name, binding, provider);
  args.push(...managedContainerArguments(lease));
  verificationEnvironment(args, config.testStack);
  let id: string | undefined;
  try {
    id = await withHostPolicy(async (policy) =>
      (await docker('run', '-d', ...policy, ...args, image)).trim(),
    );
    await lease.attach(id);
    await waitForHost(id);
    workers.track(name, id, lease);
    return { id, name, alreadyRunning: false };
  } catch (error) {
    return retainManagedFailure(id, config.storage, error).finally(() =>
      workers.release(name, lease),
    );
  }
}

/** Build the configured receipt stack from the pinned Host checkout. */
function testStackFor(config: HostAssignment, name: string) {
  if (config.testStack)
    return new TestStackRuntime(
      config.storage,
      name + '-test',
      config.testStack,
      config.checkout,
      config.revision,
      config.image.base,
    );
}

function managedContainerArguments(lease: Awaited<ReturnType<ManagedWorkers['allocate']>>) {
  return [
    '--publish',
    '127.0.0.1::' + endpoint.executorPort,
    '--env',
    'ARC_HOST_MANAGED_CODEX=' +
      JSON.stringify({ environment: lease.environment, digest: lease.digest }),
    ...mount(lease.control, endpoint.control, true),
    ...mount(lease.tools, endpoint.tools),
    ...((lease.testStack && [
      '--env',
      'ARC_HOST_TEST_STACK_SOCKET=' + join(endpoint.control, testStackSocketName),
    ]) ||
      []),
  ];
}

async function verifyDataNetwork(network: string) {
  const [bridge] = JSON.parse(await docker('network', 'inspect', network)) as Array<{
    Internal: boolean;
  }>;
  if (!bridge?.Internal) throw new Error('Host requires the private platform data network');
}

async function verifyEgress(network: string) {
  const [bridge] = JSON.parse(await docker('network', 'inspect', network)) as Array<{
    Internal: boolean;
    Driver: string;
  }>;
  if (!bridge || bridge.Internal || bridge.Driver !== 'bridge')
    throw new Error('Host outbound access requires a dedicated Docker bridge');
}

function allocateWorker(config: HostAssignment, name: string, workers: ManagedWorkers) {
  const stack = testStackFor(config, name);
  return workers.allocate(
    name,
    checkout,
    mountedStorage(config),
    stack,
    config.postgresqlImage
      ? { request: config.request, postgresqlImage: config.postgresqlImage }
      : undefined,
    { request: config.request, remote: config.remote },
  );
}

function verificationEnvironment(args: string[], stack: HostAssignment['testStack']) {
  if (stack?.supervised)
    args.push('--env', 'ARC_HOST_SUPERVISED_CHECKS=' + JSON.stringify(stack.supervised));
  if (stack?.assembly) args.push('--env', 'ARC_HOST_ASSEMBLY_COMMAND=' + stack.assembly);
}
