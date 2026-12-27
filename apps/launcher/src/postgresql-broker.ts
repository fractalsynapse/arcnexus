import { isDeepStrictEqual } from 'node:util';
import {
  fixtureKey,
  postgresRequest,
  postgresSocket,
} from '../../../packages/execution/src/postgresql-provider.js';
import type { RequiredCheckAssignment } from '../../../packages/coordination/src/index.js';
import { PrivatePostgres } from './private-postgres.js';
import { WorkerBroker } from './worker-broker.js';
import { docker } from './docker-host-image.js';

type Request = ReturnType<typeof postgresRequest.parse>;
export type PrivateAssignment = { request: string; postgresqlImage: string };

interface Active {
  assignment: RequiredCheckAssignment;
  socket?: string;
}

/** Reserve verification independently for every dispatched milestone, even during preparation. */
export class PostgreSQLBroker extends WorkerBroker<Request> {
  private container?: string;
  private resume?: (signal?: AbortSignal) => Promise<void>;

  /** Use the Docker identity established by the launcher, never a submitted worker ID. */
  attach(container: string) {
    this.container = container;
  }

  private readonly active = new Map<string, Active>();

  /** Only this lease's active preparation may supply a database mount. */
  socketFor(assignment: RequiredCheckAssignment, milestone = '') {
    const entry = this.active.get(milestone);
    if (!entry?.socket || !isDeepStrictEqual(assignment, entry.assignment))
      throw new Error('No matching active PostgreSQL fixture');
    return entry.socket;
  }

  private readonly serverRuntime: PrivatePostgres;

  /** Bind the trusted local image to this lease. */
  constructor(
    control: string,
    private readonly assignment: PrivateAssignment,
    private readonly scheduler?: import('./receipt-hosts.js').ReceiptHosts,
    private readonly stack?: import('./test-stack-broker.js').TestStackBroker,
  ) {
    super(postgresSocket, postgresRequest);
    this.serverRuntime = new PrivatePostgres(control, assignment.postgresqlImage);
  }

  /** Verify image availability before starting the Host. */
  protected async prepare(signal: AbortSignal) {
    signal.throwIfAborted();
    await docker('image', 'inspect', this.assignment.postgresqlImage);
  }

  /** Independent project effects need no cross-owner queue. */
  protected partition(request: Request) {
    return request.milestone ?? '';
  }

  /** Settle every sibling even if one cleanup fails. */
  protected async release() {
    const all = await Promise.allSettled(
      [...this.active].map(([key, value]) => this.retire(key, value.assignment)),
    );
    const failures = all.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
    if (failures.length) throw new AggregateError(failures, 'PostgreSQL cleanup failed');
  }

  /** Validate the complete assignment even if a caller resubmits its fixture key. */
  private async retire(key: string, assignment: RequiredCheckAssignment) {
    const active = this.active.get(key);
    if (active && !isDeepStrictEqual(active.assignment, assignment))
      throw Error('Foreign PostgreSQL attempt');
    if (active) active.socket = undefined;
    await this.serverRuntime.dispose(assignment);
    this.active.delete(key);
  }

  /** Only an exclusive standalone check may lend the entire worker's slot. */
  private async start(key: string, assignment: RequiredCheckAssignment, signal: AbortSignal) {
    if (this.active.has(key)) throw Error('PostgreSQL preparation still active');
    const proof = key ? this.stack?.proof(key, this.assignment.postgresqlImage) : undefined;
    if (key && !proof) throw Error('Missing milestone Compose project');
    const entry: Active = { assignment };
    this.active.set(key, entry);
    if (!key && this.scheduler) {
      if (!this.container) throw Error('Unattached PostgreSQL worker');
      this.resume = await this.scheduler.suspend(this.container);
    }
    const prepared = await this.serverRuntime.prepare(assignment, signal, proof);
    entry.socket = prepared.socket;
    return prepared.fixture;
  }

  /** Reject a foreign receipt, provider or sibling effect before touching Docker. */
  protected async apply(request: Request, signal: AbortSignal) {
    const { action, assignment } = request;
    const key = this.partition(request);
    if (
      assignment.receipt !== this.assignment.request ||
      assignment.provider !== this.serverRuntime.provider
    )
      throw Error('Foreign PostgreSQL assignment');
    for (const [other, active] of this.active)
      if (
        other !== key &&
        (!key || !other || fixtureKey(active.assignment) === fixtureKey(assignment))
      )
        throw Error('Foreign PostgreSQL attempt');
    if (request.milestone !== assignment.milestone) throw Error('Foreign PostgreSQL milestone');
    if (action === 'dispose') {
      await this.retire(key, assignment);
      if (!key) {
        const resume = this.resume;
        this.resume = undefined;
        await resume?.(signal);
      }
      return null;
    }
    signal.throwIfAborted();
    return this.start(key, assignment, signal);
  }
}
