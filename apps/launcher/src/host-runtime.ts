import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { textDigest } from '../../../packages/foundation/src/index.js';
import { hostAssignmentSchema, type HostAssignment } from './host-assignment.js';
import { docker, verifyHostImage } from './docker-host-image.js';
import { hostPolicyIdentity, matchesHostPolicy, withHostPolicy } from './host-policy.js';
import { provisionHostCheckout, regularPath } from './host-workspace.js';
import { hostBecameReady, waitForHost } from './host-readiness.js';
import { managedCodexWorker as endpoint } from '../../../packages/execution/src/app-server.js';
import type { ManagedWorkers } from './managed-workers.js';

const checkout = '/var/lib/arcnexus/repository';
const storage = '/var/lib/arcnexus/state';
const credential = '/run/arcnexus/credential';
const assignment = '/run/arcnexus/assignment.json';
const database = '/run/arcnexus/database';
const githubKey = '/run/arcnexus/github-app.pem';
const publisherToken = '/run/arcnexus/staging-publisher-token';

function credentials(config: HostAssignment) {
  if (config.appServer) return;
  const home = config.credentials;
  if (!home) throw new Error('Codex credentials are missing for this Host');
  if (config.parallel) {
    verifyPrivatePath(home, true);
    verifyPrivatePath(join(home, 'auth.json'), false);
    return;
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (regularPath(home, true).mode & 0o077)
    throw new Error('Codex credential storage requires private directory permissions');
  if (!config.seedCredentials) return;
  const source = regularPath(config.seedCredentials, false);
  if (source.mode & 0o077) throw new Error('Codex credential source must be private');
  const target = join(home, 'auth.json');
  try {
    copyFileSync(config.seedCredentials, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (regularPath(target, false).mode & 0o077)
    throw new Error('Codex credential destination must be private');
}

function verifyPrivatePath(path: string, directory: boolean) {
  if (regularPath(path, directory).mode & 0o077)
    throw new Error('Parallel Codex credential storage requires private permissions');
}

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
  credentials(config);
  if (config.github && regularPath(config.github.privateKeyFile, false).mode & 0o077)
    throw new Error('Hosted GitHub App credential must be private');
  if (config.stagingPublisher && regularPath(config.stagingPublisher.tokenFile, false).mode & 0o077)
    throw new Error('Hosted staging publisher token must be private');
  return writeAssignment(config);
}

/** Persist the credential reference and exact source and runtime across Host replacement. */
function writeAssignment(config: HostAssignment) {
  const runtime = { image: config.image.approvedImage, base: config.image.base };
  const file = join(
    config.storage,
    'host-assignment-' +
      textDigest(
        JSON.stringify(
          config.request ? [config.revision, runtime, config.request] : [config.revision, runtime],
        ),
      ) +
      '.json',
  );
  const value = JSON.stringify(assignmentBody(config, runtime));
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
    remote: config.remote,
    revision: config.revision,
    directory: checkout,
    storage: mountedStorage(config),
    runtime,
    githubAppId: config.github?.appId,
    request: config.request,
    parallel: config.parallel,
  };
}

function mountedStorage(config: HostAssignment) {
  return (config.parallel || config.appServer) && config.request
    ? join(storage, config.request)
    : storage;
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
  provider?: string,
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
    ...assignmentLabels(config.request, provider),
    ...containerEnvironment(config, name),
    ...mount(config.checkout, checkout),
    ...mount(config.storage, mountedStorage(config)),
    ...(config.credentials ? mount(config.credentials, credential) : []),
    ...mount(config.database, database, true),
    ...mount(file, assignment, true),
    ...(config.github ? mount(config.github.privateKeyFile, githubKey, true) : []),
  ];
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
    ...(config.credentials ? ['--env', 'CODEX_HOME=' + credential] : []),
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

function assignmentLabels(receipt?: string, provider?: string) {
  return [
    ...(receipt ? ['--label', 'io.arcnexus.request=' + receipt] : []),
    ...(provider ? ['--label', 'io.arcnexus.provider=' + provider] : []),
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

function hostName(credentials: string) {
  return 'arcnexus-host-' + textDigest(credentials);
}

/** Count actual active and unsettled workers, including pre-upgrade local assignments. */
export async function occupiedProviderHosts(provider: string, credentials: readonly string[]) {
  const output = await docker(
    'container',
    'ls',
    '-aq',
    '--filter',
    'label=io.arcnexus.provider=' + provider,
  );
  const [providerHosts, legacyHosts] = await Promise.all([
    inspectHosts(output.trim().split(/\s+/).filter(Boolean)),
    Promise.all(credentials.map((path) => existingHost(hostName(path)))),
  ]);
  const containers = new Map(
    [...providerHosts, ...legacyHosts].flatMap((host) => (host ? [[host.Id, host] as const] : [])),
  );
  return [...containers.values()].filter(occupied).map((host) => ({
    id: host.Id,
    running: host.State.Running,
  }));
}

function occupied(host: NonNullable<Awaited<ReturnType<typeof existingHost>>>) {
  return host.State.Running || (!!host.Config.Labels['io.arcnexus.request'] && !releasedHost(host));
}

/** Locate the same Host for recovery before offering a free credential to another receipt. */
export async function availableReceiptHost(
  credentials: readonly string[],
  request: string | undefined,
  project: string,
) {
  const slots = await Promise.all(
    credentials.map(async (path) => ({ path, host: await existingHost(hostName(path)) })),
  );
  const retained = slots.filter(
    ({ host }) =>
      host &&
      host.Config.Labels['io.arcnexus.request'] === request &&
      host.Config.Labels['io.arcnexus.project'] === project,
  );
  const available =
    retained.find(({ host }) => host?.State.Running) ??
    retained.find(({ host }) => host && !releasedHost(host)) ??
    retained[0] ??
    slots.find(({ host }) => !host || releasedHost(host));
  return {
    credentials: available?.path,
    existing: available?.host?.Id,
    running: slots.flatMap(({ host }) => (host?.State.Running ? [host.Id] : [])),
  };
}

/** Bind every managed worker to its receipt without reserving a credential mount. */
export async function availableManagedHost(provider: string, request: string, project: string) {
  const host = await existingHost(managedHostName(provider, request));
  return {
    managed: !host || host.Config.Labels['io.arcnexus.project'] === project,
    credentials: undefined,
    existing: host?.Id,
    running: host?.State.Running ? [host.Id] : [],
  };
}

function managedHostName(provider: string, request: string) {
  return 'arcnexus-managed-' + textDigest(JSON.stringify([provider, request]));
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
  if ((!config.parallel && !config.appServer) || !config.request) return config;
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
export async function startHost(
  input: unknown,
  acceptStagedRevision = false,
  provider?: string,
  workers?: ManagedWorkers,
) {
  const config = scopedHost(hostAssignmentSchema.parse(input));
  await verifyDataNetwork(config.network);
  if (config.egress) await verifyEgress(config.egress);
  const image = await verifyHostImage(config.image);
  const file = prepare(config);
  const binding = textDigest(JSON.stringify([config, hostPolicyIdentity]));
  if (config.appServer) {
    if (!provider || !workers || !config.request)
      throw new Error('Managed Codex requires its connected launcher');
    return startManagedHost(config, image, file, binding, provider, workers, config.request);
  }
  if (!config.credentials) throw new Error('The legacy Host requires local credentials');
  return startLegacyHost(config, image, file, binding, provider, acceptStagedRevision);
}

async function startLegacyHost(
  config: HostAssignment,
  image: string,
  file: string,
  binding: string,
  provider: string | undefined,
  acceptStagedRevision: boolean,
) {
  const name = hostName(config.credentials!);
  const existing = await existingHost(name);
  if (
    existing?.Image === image &&
    existing.Config.Labels['io.arcnexus.assignment'] === binding &&
    matchesHostPolicy(existing)
  ) {
    const alreadyRunning = existing.State.Running;
    if (!alreadyRunning) await docker('start', name);
    await waitForHost(existing.Id);
    return { id: existing.Id, name, alreadyRunning };
  }
  const replaced =
    existing && (await releaseHost(existing, name, image, config, acceptStagedRevision));
  const args = containerArguments(config, file, name, binding, provider);
  const id = await withHostPolicy(async (policy) =>
    (await docker('run', '-d', ...policy, ...args, image)).trim(),
  );
  await waitForHost(id);
  if (replaced) await docker('container', 'rm', replaced);
  return { id, name, alreadyRunning: false };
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
  const name = managedHostName(provider, request);
  const existing = await existingHost(name);
  if (existing) {
    assertManagedIdentity(existing, image, binding, config, provider);
    if (existing.State.Running && workers.get(name)) {
      await waitForHost(existing.Id);
      return { id: existing.Id, name, alreadyRunning: true };
    }
    if (existing.State.Running) await docker('stop', existing.Id);
    await docker('container', 'rm', existing.Id);
  }
  return bootManagedHost(config, image, file, name, binding, provider, workers);
}

/** Verify the retained Docker identity before touching the earlier receipt's worker process. */
function assertManagedIdentity(
  host: NonNullable<Awaited<ReturnType<typeof existingHost>>>,
  image: string,
  binding: string,
  config: HostAssignment,
  provider: string,
) {
  const labels = host.Config.Labels;
  if (
    !matchesHostPolicy(host) ||
    host.Image !== image ||
    labels['io.arcnexus.assignment'] !== binding ||
    labels['io.arcnexus.request'] !== config.request ||
    labels['io.arcnexus.project'] !== config.project ||
    labels['io.arcnexus.provider'] !== provider
  )
    throw new Error('Managed Host differs from its retained receipt');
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
  const lease = await workers.allocate(name, checkout, mountedStorage(config));
  const args = [
    ...containerArguments(config, file, name, binding, provider),
    ...managedContainerArguments(lease),
  ];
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
    if (id) await discardUnclaimedHost(id);
    await workers.release(name, lease);
    throw error;
  }
}

/** Free a failed startup only when its stopped init never announced claim readiness. */
async function discardUnclaimedHost(id: string) {
  try {
    await docker('stop', id);
    if (!(await hostBecameReady(id))) await docker('container', 'rm', id);
  } catch (error) {
    console.error('Unable to verify pre-claim worker cleanup: ' + (error as Error).message);
  }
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
  ];
}

async function verifyDataNetwork(network: string) {
  const [bridge] = JSON.parse(await docker('network', 'inspect', network)) as Array<{
    Internal: boolean;
  }>;
  if (!bridge?.Internal) throw new Error('Host requires the private platform data network');
}

/** The gateway issues a new revision only after its predecessor relinquishes the project lane. */
async function releaseHost(
  existing: NonNullable<Awaited<ReturnType<typeof existingHost>>>,
  name: string,
  image: string,
  config: HostAssignment,
  acceptStagedRevision: boolean,
) {
  if (
    (!acceptStagedRevision && !config.request) ||
    existing.Image !== image ||
    existing.Config.Labels['io.arcnexus.project'] !== config.project ||
    !matchesHostPolicy(existing)
  )
    throw new Error('Existing Host belongs to a different approved assignment');
  if (config.parallel || existing.Config.Labels['io.arcnexus.request']) {
    if (!releasedHost(existing))
      throw new Error('The Host credential assignment is still retained');
  } else if (existing.State.Running) await docker('stop', existing.Id);
  await docker('rename', existing.Id, name + '-previous-' + existing.Id);
  return existing.Id;
}

async function verifyEgress(network: string) {
  const [bridge] = JSON.parse(await docker('network', 'inspect', network)) as Array<{
    Internal: boolean;
    Driver: string;
  }>;
  if (!bridge || bridge.Internal || bridge.Driver !== 'bridge')
    throw new Error('Host outbound access requires a dedicated Docker bridge');
}
