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
import { availableReceiptHost, occupiedProviderHosts, startHost } from './host-runtime.js';
import { waitForContainer } from './docker-host-image.js';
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
  const captured = new Map<string, HostAssignment>();
  const receipts = configuredReceipts(provider, [...assigned.values()]);
  try {
    await readServerEvents(body, async (frame) => {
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
    });
  } finally {
    receipts.close();
  }
}

/** Start an explicitly assigned fixture only when it fits the registered provider's worker pool. */
export function startProviderHost(provider: string, input: unknown) {
  const assignment = hostAssignmentSchema.parse(input);
  const paths = [assignment.credentials];
  const { occupied, available, dispatch, start } = providerRuntime(provider, paths);
  return dispatch(async () => {
    const workers = await occupied();
    const slot = await available(paths, assignment.request, assignment.project);
    if (!providerHasSlot(workers, slot, configuredHostConcurrency()))
      throw new Error(
        'The provider has no available worker and credential slot for this assignment',
      );
    return start(assignment, false);
  });
}

function configuredReceipts(provider: string, assigned: readonly ConfiguredHost[]) {
  const paths = [
    ...new Set(
      assigned.flatMap(({ credentials, parallelCredentials }) => [
        credentials,
        ...(parallelCredentials ?? []),
      ]),
    ),
  ];
  return new ReceiptHosts(providerRuntime(provider, paths), configuredHostConcurrency());
}

function providerRuntime(provider: string, paths: readonly string[]) {
  return {
    available: availableReceiptHost,
    occupied: () => occupiedProviderHosts(provider, paths),
    start: (assignment: unknown, staged?: boolean) => startHost(assignment, staged, provider),
    wait: waitForContainer,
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
  const pin = await captureHost(captured, config, target);
  return receipts.offer(
    pin,
    target,
    (target.parallel && config.parallelCredentials) || [config.credentials],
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
  const serial = configured.map(({ credentials }) => credentials);
  const parallel = configured.flatMap(({ parallelCredentials }) => parallelCredentials ?? []);
  for (const [index, path] of parallel.entries()) {
    if ([...serial, ...parallel.slice(0, index)].some((other) => overlaps(path, other)))
      throw new Error('Parallel credential homes must be distinct private directories');
  }
}

function overlaps(path: string, other: string) {
  return path === other || path.startsWith(other + '/') || other.startsWith(path + '/');
}
