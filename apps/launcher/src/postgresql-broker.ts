import { isDeepStrictEqual } from 'node:util';
import {
  postgresRequest,
  postgresSocket,
} from '../../../packages/execution/src/postgresql-provider.js';
import type { RequiredCheckAssignment } from '../../../packages/coordination/src/index.js';
import { PrivatePostgres } from './private-postgres.js';
import { WorkerBroker } from './worker-broker.js';
import { docker } from './docker-host-image.js';

type Request = ReturnType<typeof postgresRequest.parse>;
export type PrivateAssignment = { request: string; postgresqlImage: string };

/** The lease holds at most its currently executing check, including uncertain preparation. */
export class PostgreSQLBroker extends WorkerBroker<Request> {
  private container?: string;
  private resume?: (signal?: AbortSignal) => Promise<void>;

  /** Use the Docker identity established by the launcher, never a submitted worker ID. */
  attach(container: string) {
    this.container = container;
  }

  private preparedSocket?: string;

  /** Only this lease's active preparation may supply a database mount. */
  socketFor(assignment: RequiredCheckAssignment) {
    if (!this.preparedSocket || !isDeepStrictEqual(assignment, this.current))
      throw new Error('No matching active PostgreSQL fixture');
    return this.preparedSocket;
  }

  private current?: RequiredCheckAssignment;
  private readonly serverRuntime: PrivatePostgres;

  /** Bind the trusted local image to this lease. */
  constructor(
    control: string,
    private readonly assignment: PrivateAssignment,
    private readonly scheduler?: import('./receipt-hosts.js').ReceiptHosts,
  ) {
    super(postgresSocket, postgresRequest);
    this.serverRuntime = new PrivatePostgres(control, assignment.postgresqlImage);
  }

  /** Verify image availability before starting the Host. */
  protected async prepare(signal: AbortSignal) {
    signal.throwIfAborted();
    await docker('image', 'inspect', this.assignment.postgresqlImage);
  }

  /** Dispose the current attempt even after transport loss. */
  protected async release() {
    if (!this.current) return;
    this.preparedSocket = undefined;
    await this.serverRuntime.dispose(this.current);
    this.current = undefined;
  }

  /** Match the receipt and hold continuation until capacity returns. */
  protected async apply({ action, assignment }: Request, signal: AbortSignal) {
    if (
      assignment.receipt !== this.assignment.request ||
      assignment.provider !== this.serverRuntime.provider
    )
      throw new Error('Foreign PostgreSQL assignment');
    if (action === 'dispose') {
      if (this.current && !isDeepStrictEqual(this.current, assignment))
        throw new Error('Foreign PostgreSQL attempt');
      try {
        if (this.current) await this.release();
        else await this.serverRuntime.dispose(assignment);
      } finally {
        const resume = this.resume;
        this.resume = undefined;
        await resume?.(signal);
      }
      return null;
    }
    signal.throwIfAborted();
    if (this.current) throw new Error('PostgreSQL preparation still active');
    if (this.scheduler) {
      if (!this.container) throw new Error('Unattached PostgreSQL worker');
      this.resume = await this.scheduler.suspend(this.container);
    }
    this.current = assignment;
    const prepared = await this.serverRuntime.prepare(assignment, signal);
    this.preparedSocket = prepared.socket;
    return prepared.fixture;
  }
}
