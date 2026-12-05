import { readFileSync } from 'node:fs';
import { serverEvent } from '../../../packages/foundation/src/server-events.js';
import { readServerEvents } from '../../../packages/foundation/src/index.js';
import { z } from 'zod';
import {
  configuredHostSchema,
  hostNoticeSchema,
  type ConfiguredHost,
  type HostNotice,
} from './host-assignment.js';
import { availableManagedHost, occupiedProviderHosts, startHost } from './host-runtime.js';
import { waitForContainer } from './docker-host-image.js';
import { withCodexAccount } from './codex-account.js';
import { ManagedWorkers } from './managed-workers.js';
import { providerDispatch } from './provider-dispatch.js';
import { configuredHostConcurrency, providerLockFile } from './settings.js';
import { stagedHost } from './host-workspace.js';
import { ReceiptHosts } from './receipt-hosts.js';

type BoundHost = Extract<ConfiguredHost, { revision: string }>;

const identity = ({ project, revision }: BoundHost | HostNotice) => project + '/' + revision;

/** Match only a project identity and revision approved on this machine. */
export async function serveAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  provider: string,
  file?: string,
) {
  const assigned = readAssignments(file);
  return withManagedWorkers((workers) => consumeAssignments(body, provider, assigned, workers));
}

export async function withManagedWorkers<T>(effect: (workers: ManagedWorkers) => Promise<T>) {
  const executable = process.env.ARC_LAUNCHER_CODEX_EXECUTABLE;
  const home = process.env.ARC_LAUNCHER_CODEX_HOME;
  if (!executable || !home)
    throw new Error('Configure the approved managed Codex executable and private account');
  return withCodexAccount(executable, home, async (account) => {
    if ((await account.mode()) !== 'chatgpt')
      throw new Error('Sign in to the launcher-owned Codex account before connecting');
    const workers = new ManagedWorkers(account.connection);
    try {
      return await effect(workers);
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
  workers: ManagedWorkers,
) {
  const captured = new Map<string, BoundHost>();
  const receipts = new ReceiptHosts(providerRuntime(provider, workers), configuredHostConcurrency);
  try {
    await readServerEvents(
      body,
      (frame) => dispatchAssignment(assigned, receipts, captured, frame),
      workers.signal,
    );
  } finally {
    receipts.close();
  }
}

async function dispatchAssignment(
  assigned: Map<string, ConfiguredHost>,
  receipts: ReceiptHosts,
  captured: Map<string, BoundHost>,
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

function providerRuntime(provider: string, workers: ManagedWorkers) {
  return {
    available: (request: string, project: string) =>
      availableManagedHost(provider, request, project),
    occupied: () => occupiedProviderHosts(provider),
    start: (assignment: unknown) => startHost(assignment, provider, workers),
    wait: async (id: string, signal: AbortSignal) => {
      const clean = await waitForContainer(id, signal);
      await workers.exited(id);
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
  captured: Map<string, BoundHost>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  const binding = await captureHost(captured, config, target);
  return receipts.offer(binding, target);
}

async function captureHost(
  captured: Map<string, BoundHost>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  if (!('stagingBranch' in config)) return config;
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
  const assigned = new Map(
    configured.map((config) => [
      'stagingBranch' in config ? config.project : identity(config),
      config,
    ]),
  );
  if (assigned.size !== configured.length) throw new Error('Duplicate local Host assignment');
  return assigned;
}
