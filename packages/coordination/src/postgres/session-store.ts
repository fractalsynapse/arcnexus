import { chargeQuery } from '../host-timing.js';
import { channel } from 'node:diagnostics_channel';
import { createHash, randomUUID } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { Coordination } from '../index.js';
import type {
  JournalBackend,
  JournalStatement,
  JournalStore,
  JournalValue,
} from '../journal-store.js';
import { receiptRounds } from './session-protocol.js';
import { SessionPeer } from './session-peer.js';
import { postgresStagingIntegration } from './staging-integration.js';
import { lockHostedProject } from './session-schema.js';
import { artifactBytes, artifactDigest, insertArtifact } from './artifacts.js';
import { historyOperations } from './project-history.js';
import type { QueryResultRow } from 'pg';

export interface HostedProject {
  project: string;
  worker: string;
  connectionString: string;
  request?: string;
  exclusivePublication?: boolean;
}

const queries = channel('arcnexus.host.query');

type Parameter = JournalValue | Record<string, JournalValue>;

function bind(sql: string, input: Parameter[]) {
  const values: Array<string | number | null> = [];
  const named = typeof input[0] === 'object' && input[0] !== null ? input[0] : undefined;
  let position = named ? 1 : 0;
  const statement = sql
    .replace(/\b(json_extract|json_type)\(/g, 'arcnexus_coordination.$1(')
    .replace(/:([a-z]+)|\?/g, (_, name?: string) => {
      const value =
        name && named ? (named as Record<string, JournalValue>)[name] : input[position++];
      if (typeof value === 'object' && value !== null)
        throw new Error('Unexpected journal SQL parameter');
      values.push(typeof value === 'bigint' ? value.toString() : (value ?? null));
      return '$' + values.length + (name ? '::bigint' : '');
    });
  return { sql: statement, values };
}

/** Resolve the native lifecycle's small query interface against one project-scoped SQL session. */
class PostgresStore implements JournalStore {
  private readonly peer = new SessionPeer();
  private readonly lease: string;
  readonly signal = this.peer.signal;
  readonly stagingIntegration?: JournalStore['stagingIntegration'];

  /** Bind the trusted project and worker before accepting a journal query. */
  constructor(
    readonly key: string,
    private readonly project: HostedProject,
  ) {
    this.lease = JSON.stringify({ worker: project.worker, id: randomUUID() });
    try {
      this.peer.request({
        kind: 'open',
        connectionString: project.connectionString,
        project: project.project,
        worker: project.worker,
        request: project.request,
      });
      if (project.request)
        this.stagingIntegration = postgresStagingIntegration(
          project.project,
          project.request,
          project.connectionString,
          (run) => this.guard(run),
          this.signal,
        );
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Return the exact opaque owner identity shared by this writer and its children. */
  get stagingReceipt() {
    return this.project.request;
  }

  /** Return the exact opaque owner identity shared by this writer and its children. */
  holder() {
    return this.lease;
  }

  /** Hosted departures require independent reconciliation through the launcher boundary. */
  canReclaim() {
    return false;
  }

  /** Refuse a stale writer across independent application processes. */
  guard(run?: number) {
    this.signal.throwIfAborted();
    const { request, worker, project } = this.project;
    if (
      request &&
      !this.query(
        `SELECT id FROM arcnexus_coordination.workflow_requests
         WHERE id=$1 AND worker=$2 AND project=$3 AND state='running' AND scoped_claim=id`,
        [request, worker, project],
      ).rows.length
    )
      this.peer.invalidate(new Error('Hosted command claim was lost'));
    if (run === undefined) return;
    if (
      !this.query('SELECT id FROM runs WHERE id=$1 AND lease=$2 AND active=1', [run, this.lease])
        .rows.length
    )
      this.peer.invalidate(new Error('Hosted writer no longer owns the task'));
  }

  /** Run a journal transaction under the same project lock used by hosted admission. */
  exec(sql: string) {
    if (sql === 'BEGIN IMMEDIATE') {
      this.query('BEGIN');
      this.query(lockHostedProject, [this.project.project]);
      return;
    }
    this.query(sql === 'BEGIN' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : sql);
  }

  /** Preserve native statement results while returning exact PostgreSQL sequence values. */
  prepare(sql: string): JournalStatement {
    const execute = (values: Parameter[], insert = false) => {
      const bound = bind(insert ? sql + ' RETURNING id' : sql, values);
      return this.query(bound.sql, bound.values);
    };
    return {
      all: (...values: Parameter[]) => execute(values).rows,
      get: (...values: Parameter[]) => execute(values).rows[0],
      run: (...values: Parameter[]) => {
        const inserted = /^\s*INSERT INTO /i.test(sql);
        const result = execute(values, inserted);
        return {
          changes: result.changes,
          lastInsertRowid: BigInt(String(result.rows[0]?.id ?? 0)),
        };
      },
    };
  }

  /** Close the writer session while preserving its durable lane if unfinished. */
  close() {
    this.peer.close();
  }

  /** Publish immutable bytes using this writer's verified project binding. */
  retainArtifact(execution: string, reference: string, digest: string, bytes: Buffer) {
    const scope = [this.project.project, reference];
    const written = this.query(insertArtifact, [
      ...scope,
      execution,
      digest,
      bytes.toString('base64'),
      isUtf8(bytes) && !bytes.includes(0) ? 'true' : 'false',
    ]);
    if (!written.changes && this.query(artifactDigest, scope).rows[0]?.digest !== digest)
      throw new Error('Retained artifact bytes changed');
  }

  /** Resolve the original bytes from the verified project database. */
  readArtifact(reference: string) {
    const result = this.query(artifactBytes, [this.project.project, reference]).rows[0]?.base64;
    if (typeof result === 'string') return Buffer.from(result, 'base64');
  }

  /** Find committed content using the bound project and evidence identity. */
  hasArtifact(reference: string) {
    return Boolean(this.query(artifactDigest, [this.project.project, reference]).rows[0]);
  }

  /** Reuse the public history operations under the Host's verified project binding. */
  projectHistory(action: string, input: unknown) {
    const project = this.project.project;
    const operations = historyOperations(
      {
        query: async <Row extends QueryResultRow>(sql: string, values: (string | null)[]) => ({
          rows: this.query(sql, values).rows as Row[],
        }),
      },
      async () => project,
    );
    if (!Object.hasOwn(operations, action)) throw new Error('Unknown project history operation');
    return operations[action as keyof typeof operations].execute(
      { project, principal: this.project.worker },
      input,
    );
  }

  /** Execute on the dedicated writer and wait for PostgreSQL to acknowledge it. */
  private query(sql: string, values: Array<string | number | null> = []) {
    const start = performance.now();
    let result;
    try {
      result = this.peer.request({ kind: 'query', sql, values });
      return result;
    } finally {
      const elapsedMs = performance.now() - start;
      const fingerprint = createHash('sha256').update(sql).digest('hex');
      chargeQuery(fingerprint, elapsedMs, result?.databaseMs, result?.rows.length);
      if (queries.hasSubscribers)
        queries.publish({
          start,
          elapsedMs,
          databaseMs: result?.databaseMs,
          fingerprint,
          rows: result?.rows.length,
          changes: result?.changes,
          failed: !result,
        });
    }
  }
}

/** Construct a Host coordination backend bound to one verified project assignment. */
export function hostedProjectCoordination(project: HostedProject) {
  const identity = randomUUID();
  const key = (remote: string) => {
    if (remote !== project.project)
      throw new Error('The hosted writer belongs to a different project');
    return identity;
  };
  const independentHosted = Boolean(project.request) && !project.exclusivePublication;
  const backend: JournalBackend = {
    independentHosted,
    ...(independentHosted ? { roundPrefix: receiptRounds + project.request + ':' } : {}),
    exclusiveReceipt: project.exclusivePublication ? project.request : undefined,
    key,
    open: (remote) => new PostgresStore(key(remote), project),
  };
  return new Coordination(backend);
}
