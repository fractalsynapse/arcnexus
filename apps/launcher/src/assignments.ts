import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverEvent } from '../../../packages/foundation/src/server-events.js';
import { readServerEvents } from '../../../packages/foundation/src/index.js';
import {
  parseConfiguredHosts,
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
  return consumeAssignments(body, provider, assigned);
}

async function withManagedWorkers(
  lifetime: AbortController,
  effect: (workers: ManagedWorkers) => Promise<void>,
) {
  const executable = process.env.ARC_LAUNCHER_CODEX_EXECUTABLE;
  const home = process.env.ARC_LAUNCHER_CODEX_HOME;
  if (!executable || !home)
    throw new Error('Configure the approved managed Codex executable and private account');
  return withCodexAccount(executable, home, async (account) => {
    if ((await account.mode()) !== 'chatgpt')
      throw new Error('Sign in to the launcher-owned Codex account before connecting');
    const workers = new ManagedWorkers(account.connection, home);
    const lost = () => lifetime.abort(workers.signal.reason);
    workers.signal.addEventListener('abort', lost, { once: true });
    try {
      workers.signal.throwIfAborted();
      return await effect(workers);
    } finally {
      workers.signal.removeEventListener('abort', lost);
      account.connection.close();
      await workers.close();
    }
  });
}

async function consumeAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  provider: string,
  assigned: Map<string, ConfiguredHost>,
) {
  const captured = new Map<string, BoundHost>();
  const lifetime = new AbortController();
  const workers = new AssignmentAccount(lifetime);
  const capacity = { current: configuredHostConcurrency() };
  const receipts = new ReceiptHosts(providerRuntime(provider, workers), () => capacity.current);
  try {
    await readServerEvents(
      body,
      (frame) => dispatchAssignment(assigned, receipts, captured, capacity, frame),
      lifetime.signal,
    );
  } finally {
    receipts.close();
    await workers.close();
  }
}

type AccountLease = ReturnType<typeof leaseAccount>;

/** Borrow the launcher account only while starting or serving assigned Hosts. */
class AssignmentAccount {
  private lease?: AccountLease;
  private starting = false;

  /** Stop the assignment stream if the active account disconnects unexpectedly. */
  constructor(private readonly lifetime: AbortController) {}

  /** ReceiptHosts serializes calls to start. Exits can arrive while a start is pending. */
  async start(input: unknown, provider: string) {
    const lease = (this.lease ??= leaseAccount(this.lifetime));
    this.starting = true;
    try {
      const workers = await lease.ready;
      return await startHost(input, provider, workers);
    } finally {
      this.starting = false;
      await this.releaseIdle(lease);
    }
  }

  /** Release the departed worker before making the account available. */
  async exited(id: string) {
    const lease = this.lease;
    if (!lease?.workers) return;
    await lease.workers.exited(id);
    await this.releaseIdle(lease);
  }

  /** Close the account attached to this assignment connection, if any. */
  async close() {
    const lease = this.lease;
    this.lease = undefined;
    await lease?.close();
  }

  /** Preserve an account with a starting or retained worker. */
  private async releaseIdle(lease: AccountLease) {
    if (this.lease === lease && !this.starting && !lease.workers?.active) await this.close();
  }
}

function leaseAccount(lifetime: AbortController) {
  let workers: ManagedWorkers | undefined;
  let connect!: (account: ManagedWorkers) => void;
  let fail!: (error: unknown) => void;
  const ready = new Promise<ManagedWorkers>((resolve, reject) => {
    connect = resolve;
    fail = reject;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const closed = withManagedWorkers(lifetime, (account) => {
    workers = account;
    connect(account);
    return released;
  });
  void closed.catch(fail);
  return {
    ready,
    get workers() {
      return workers;
    },
    close() {
      release();
      return closed;
    },
  };
}

async function dispatchAssignment(
  assigned: Map<string, ConfiguredHost>,
  receipts: ReceiptHosts,
  captured: Map<string, BoundHost>,
  capacity: { current: number },
  frame: string,
) {
  const target = assignmentNotice(frame);
  if (!target) return;
  if (target.agentConcurrency) capacity.current = target.agentConcurrency;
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

function providerRuntime(provider: string, workers: AssignmentAccount) {
  return {
    available: (request: string, project: string, recoveryRevision?: string) =>
      availableManagedHost(provider, request, project, recoveryRevision),
    occupied: () => occupiedProviderHosts(provider),
    start: (assignment: unknown) => workers.start(assignment, provider),
    wait: async (id: string, signal: AbortSignal) => {
      const clean = await waitForContainer(id, signal);
      await workers.exited(id);
      return clean;
    },
    requestYield(capture: BoundHost, background: HostNotice, focus: HostNotice) {
      const directory = join(capture.storage, background.id);
      const temporary = join(directory, '.yield-' + focus.id);
      writeFileSync(temporary, focus.id, { mode: 0o600 });
      renameSync(temporary, join(directory, 'yield-for'));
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
    ? parseConfiguredHosts(JSON.parse(readFileSync(file, 'utf8')) as unknown)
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
