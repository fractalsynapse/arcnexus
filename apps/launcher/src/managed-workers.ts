import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  managedCodexWorker as endpoint,
  type AppServerConnection,
} from '../../../packages/execution/src/app-server.js';
import { docker } from './docker-host-image.js';
import type { ThreadLineage } from './milestone-thread.js';
import { ManagedWorkerSession } from './managed-worker-session.js';
import { PostgreSQLBroker, type PrivateAssignment } from './postgresql-broker.js';
import { TestStackBroker } from './test-stack-broker.js';
import type { TestStackRuntime } from './test-stack-runtime.js';

/** Distribute one authenticated App Server to isolated receipt-bound workers. */
export class ManagedWorkers {
  scheduler?: import('./receipt-hosts.js').ReceiptHosts;
  private readonly leases = new Map<string, ManagedWorker>();
  private closing?: Promise<void>;
  private readonly freeEnvironments = new Set<string>();
  private readonly lifetime = new AbortController();
  private readonly containers = new Map<string, { name: string; worker: ManagedWorker }>();

  /** Close worker transports when the trusted account process dies. */
  constructor(
    private readonly account: AppServerConnection,
    private readonly home?: string,
  ) {
    account.signal.addEventListener('abort', this.stop, { once: true });
  }

  /** Identify the exact broker for a still-running Host in this launcher process. */
  get(name: string) {
    return this.leases.get(name);
  }

  /** Start a private socket and a fresh executor capability for one container. */
  async allocate(
    name: string,
    root: string,
    storage: string,
    stack?: TestStackRuntime,
    fixture?: PrivateAssignment,
    receipt?: Omit<ThreadLineage, 'home'>,
  ) {
    this.lifetime.signal.throwIfAborted();
    const previous = this.leases.get(name);
    if (previous) await this.release(name, previous);
    const environment = this.freeEnvironments.values().next().value ?? randomUUID();
    this.freeEnvironments.delete(environment);
    const worker = new ManagedWorker(
      this.account,
      root,
      storage,
      environment,
      stack,
      receipt && this.home ? { ...receipt, home: this.home } : undefined,
    );
    await worker.listen(fixture, this.scheduler);
    if (this.lifetime.signal.aborted) {
      await worker.close();
      this.lifetime.signal.throwIfAborted();
    }
    this.leases.set(name, worker);
    return worker;
  }

  /** Record which worker should be released by the scheduler's existing exit observation. */
  track(name: string, container: string, worker: ManagedWorker) {
    this.containers.set(container, { name, worker });
  }

  /** Dispose the exact worker's resources before its provider slot refills. */
  async exited(container: string) {
    const retained = this.containers.get(container);
    if (!retained) return;
    this.containers.delete(container);
    await this.release(retained.name, retained.worker);
  }

  /** Release the account only after every worker finishes cleanup. */
  get active() {
    return this.leases.size > 0;
  }

  /** Let assignment consumption terminate if the trusted process is gone. */
  get signal() {
    return this.account.signal;
  }

  /** Dispose a failed start or a stopped worker without affecting its siblings. */
  async release(name: string, worker: ManagedWorker) {
    await worker.close();
    if (this.leases.get(name) !== worker) return;
    this.leases.delete(name);
    this.freeEnvironments.add(worker.environment);
  }

  /** Close the private bridges before ending the shared App Server process. */
  close() {
    return (this.closing ??= this.dispose());
  }

  /** End only the transport owned by this provider session. */
  private async dispose() {
    this.account.signal.removeEventListener('abort', this.stop);
    this.lifetime.abort();
    const leases = [...this.leases.values()];
    this.leases.clear();
    this.containers.clear();
    await Promise.all(leases.map((worker) => worker.close()));
  }

  /** Stop all workers served by this account when its transport is gone. */
  private readonly stop = () => {
    void this.close();
  };
}

/** Store the raw executor capability in the launcher and mount only this worker's sockets. */
class ManagedWorker {
  private readonly token = randomBytes(32).toString('base64url');
  readonly digest = createHash('sha256').update(this.token).digest('hex');
  readonly root = mkdtempSync(join(tmpdir(), 'arc-codex-'));
  readonly control = join(this.root, 'control');
  readonly tools = join(this.root, 'tools');
  private session?: ManagedWorkerSession;
  private listener?: Server;
  private admit!: () => void;
  private reject!: (error: unknown) => void;
  private closed?: Promise<void>;
  private postgresql?: PostgreSQLBroker;
  readonly testStack?: TestStackBroker;
  private readonly ready = new Promise<void>((resolve, reject) => {
    this.admit = resolve;
    this.reject = reject;
  });

  /** Pin the filesystem scope for requests accepted by this receipt's broker. */
  constructor(
    private readonly account: AppServerConnection,
    private readonly checkout: string,
    private readonly storage: string,
    readonly environment: string,
    stack?: TestStackRuntime,
    private readonly lineage?: ThreadLineage,
  ) {
    this.testStack = stack && new TestStackBroker(stack, () => this.postgresql);
    void this.ready.catch(() => {});
  }

  /** Accept one Host connection on a short, private Unix socket path. */
  async listen(fixture?: PrivateAssignment, scheduler?: import('./receipt-hosts.js').ReceiptHosts) {
    try {
      mkdirSync(this.control, { mode: 0o700 });
      mkdirSync(this.tools, { mode: 0o700 });
      this.postgresql =
        fixture && new PostgreSQLBroker(this.control, fixture, scheduler, this.testStack);
      await this.postgresql?.listen(this.control);
      await this.testStack?.listen(this.control);
      const listener = createServer((socket) => this.connect(socket));
      this.listener = listener;
      await new Promise<void>((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(join(this.control, endpoint.listener), resolve);
      });
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  /** Accept only the process reached through this worker's private mount. */
  private connect(socket: Socket) {
    if (this.session || this.closed) {
      socket.destroy();
      return;
    }
    this.session = new ManagedWorkerSession(
      socket,
      this.account,
      {
        environment: this.environment,
        lineage: this.lineage,
        root: this.checkout,
        storage: this.storage,
        tools: this.tools,
      },
      this.ready,
    );
  }

  /** Register Docker's loopback publication and never forward the raw bearer to its container. */
  async attach(container: string) {
    this.postgresql?.attach(container);
    const address = (await docker('port', container, endpoint.executorPort + '/tcp')).trim();
    if (!/^127\.0\.0\.1:\d+$/.test(address))
      throw new Error('Managed executor is not published on the launcher loopback');
    await this.account.request('environment/add', {
      environmentId: this.environment,
      execServerUrl: 'ws://' + address,
      authBearerToken: this.token,
    });
    this.admit();
  }

  /** Close the worker broker and release its socket directories exactly once. */
  close() {
    return (this.closed ??= this.dispose());
  }

  /** Reject readiness and clean up only resources created for this worker lease. */
  private async dispose() {
    this.reject(new Error('The managed launcher released this worker'));
    this.listener?.close();
    try {
      await this.session?.close();
    } finally {
      try {
        await this.postgresql?.close();
      } finally {
        await this.testStack?.close();
      }
      rmSync(this.root, { recursive: true, force: true });
    }
  }
}
