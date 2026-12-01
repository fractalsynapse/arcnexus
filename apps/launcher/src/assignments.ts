import { readFileSync } from 'node:fs';
import { serverEvent } from '../../../packages/foundation/src/server-events.js';
import { readServerEvents } from '../../../packages/foundation/src/index.js';
import { z } from 'zod';
import {
  configuredHostSchema,
  hostAssignmentSchema,
  hostNoticeSchema,
  type ConfiguredHost,
  type HostAssignment,
  type HostNotice,
} from './host-assignment.js';
import {
  availableManagedHost,
  availableReceiptHost,
  occupiedProviderHosts,
  startHost,
} from './host-runtime.js';
import { waitForContainer } from './docker-host-image.js';
import { withCodexAccount } from './codex-account.js';
import { ManagedWorkers } from './managed-workers.js';
import { providerDispatch } from './provider-dispatch.js';
import { configuredHostConcurrency, providerLockFile } from './settings.js';
import { stagedHost } from './host-workspace.js';
import { providerHasSlot, ReceiptHosts } from './receipt-hosts.js';

const identity = ({ project, revision }: Pick<HostNotice, 'project' | 'revision'>) =>
  project + '/' + revision;

/** Match only a project identity and revision approved on this machine. */
export async function serveAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  provider: string,
  file?: string,
) {
  const assigned = readAssignments(file);
  if (![...assigned.values()].some(({ appServer }) => appServer))
    return consumeAssignments(body, provider, assigned);
  const executable = process.env.ARC_LAUNCHER_CODEX_EXECUTABLE;
  const home = process.env.ARC_LAUNCHER_CODEX_HOME;
  if (!executable || !home)
    throw new Error('Configure the approved managed Codex executable and private account');
  return withCodexAccount(executable, home, async (account) => {
    if ((await account.mode()) !== 'chatgpt')
      throw new Error('Sign in to the launcher-owned Codex account before connecting');
    const workers = new ManagedWorkers(account.connection);
    try {
      return await consumeAssignments(body, provider, assigned, workers);
    } finally {
      account.connection.close();
      await workers.close();
    }
  });
}

async function consumeAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  provider: string,
  assigned: Map<string, ConfiguredHost>,
  workers?: ManagedWorkers,
) {
  const captured = new Map<string, HostAssignment>();
  const receipts = configuredReceipts(provider, [...assigned.values()], workers);
  try {
    await readServerEvents(
      body,
      (frame) => dispatchAssignment(assigned, receipts, captured, frame),
      workers?.signal,
    );
  } finally {
    receipts.close();
  }
}

async function dispatchAssignment(
  assigned: Map<string, ConfiguredHost>,
  receipts: ReceiptHosts,
  captured: Map<string, HostAssignment>,
  frame: string,
) {
  const target = assignmentNotice(frame);
  if (!target) return;
  const config = assigned.get(identity(target)) ?? assigned.get(target.project);
  if (!config) {
    console.error('No locally approved Host for ' + identity(target));
    return;
  }
  try {
    await launchAssignedHost(receipts, captured, config, target);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
  }
}

/** Start an explicitly assigned fixture only when it fits the registered provider's worker pool. */
export function startProviderHost(provider: string, input: unknown) {
  const assignment = hostAssignmentSchema.parse(input);
  if (!assignment.credentials)
    throw new Error('Dispatch managed workers through the connected provider');
  const paths = [assignment.credentials];
  const { occupied, available, dispatch, start } = providerRuntime(provider, paths);
  return dispatch(async () => {
    const workers = await occupied();
    const slot = await available(paths, assignment.request, assignment.project, assignment);
    if (!providerHasSlot(workers, slot, configuredHostConcurrency()))
      throw new Error(
        'The provider has no available worker and credential slot for this assignment',
      );
    return start(assignment, false);
  });
}

function configuredReceipts(
  provider: string,
  assigned: readonly ConfiguredHost[],
  workers?: ManagedWorkers,
) {
  const paths = [
    ...new Set(
      assigned.flatMap(({ credentials, parallelCredentials }) => [
        ...(credentials ? [credentials] : []),
        ...(parallelCredentials ?? []),
      ]),
    ),
  ];
  return new ReceiptHosts(providerRuntime(provider, paths, workers), configuredHostConcurrency);
}

function providerRuntime(provider: string, paths: readonly string[], workers?: ManagedWorkers) {
  return {
    available: (
      credentials: readonly string[],
      request: string | undefined,
      project: string,
      capture: HostAssignment,
    ) =>
      capture.appServer && request
        ? availableManagedHost(provider, request, project)
        : availableReceiptHost(credentials, request, project),
    occupied: () => occupiedProviderHosts(provider, paths),
    start: (assignment: unknown, staged?: boolean) =>
      startHost(assignment, staged, provider, workers),
    wait: async (id: string, signal: AbortSignal) => {
      const clean = await waitForContainer(id, signal);
      await workers?.exited(id);
      return clean;
    },
    dispatch: providerDispatch(providerLockFile(provider)),
  };
}

function assignmentNotice(frame: string) {
  const { name, data } = serverEvent(frame);
  if (name !== 'assignment') return;
  if (!data) throw new Error('Platform returned an invalid assignment notice');
  return hostNoticeSchema.parse(JSON.parse(data) as unknown);
}

async function launchAssignedHost(
  receipts: ReceiptHosts,
  captured: Map<string, HostAssignment>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  const capturedHost = await captureHost(captured, config, target);
  const managed = target.id && config.appServer;
  const pin = managed
    ? { ...capturedHost, credentials: undefined, seedCredentials: undefined }
    : { ...capturedHost, appServer: undefined };
  const paths =
    (target.parallel && config.parallelCredentials) ||
    (config.credentials ? [config.credentials] : []);
  return receipts.offer(
    pin,
    target,
    managed ? [] : paths,
    !!target.id || 'stagingBranch' in config,
  );
}

async function captureHost(
  captured: Map<string, HostAssignment>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  if (!('stagingBranch' in config)) {
    const { parallelCredentials: _parallelCredentials, ...pin } = config;
    return pin;
  }
  const previous = captured.get(target.project);
  if (previous?.revision === target.revision) return previous;
  const pin = await stagedHost(config, target.revision);
  captured.set(target.project, pin);
  return pin;
}

function readAssignments(file?: string) {
  const configured = file
    ? z.array(configuredHostSchema).parse(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    : [];
  verifyCredentialPools(configured);
  const assigned = new Map(
    configured.map((config) => [
      'stagingBranch' in config ? config.project : identity(config),
      config,
    ]),
  );
  if (assigned.size !== configured.length) throw new Error('Duplicate local Host assignment');
  return assigned;
}

function verifyCredentialPools(configured: ConfiguredHost[]) {
  const serial = configured.flatMap(({ credentials }) => (credentials ? [credentials] : []));
  const parallel = configured.flatMap(({ parallelCredentials }) => parallelCredentials ?? []);
  for (const [index, path] of parallel.entries()) {
    if ([...serial, ...parallel.slice(0, index)].some((other) => overlaps(path, other)))
      throw new Error('Parallel credential homes must be distinct private directories');
  }
}

function overlaps(path: string, other: string) {
  return path === other || path.startsWith(other + '/') || other.startsWith(path + '/');
}
