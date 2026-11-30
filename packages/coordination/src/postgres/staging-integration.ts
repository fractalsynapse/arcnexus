import { Client } from 'pg';
import type { JournalStore } from '../journal-store.js';
import { StagingIntegrationUnavailable } from '../staging-integration.js';

const pending = 'arcnexus_coordination.pending_staging';
const key = "hashtextextended('arcnexus/staging/' || $1, 0)";

/** Wait for the staging fence without blocking the execution journal or sibling tasks. */
export function postgresStagingIntegration(
  project: string,
  request: string,
  connectionString: string,
  guard: (run: number) => void,
  signal: AbortSignal,
): NonNullable<JournalStore['stagingIntegration']> {
  return async (run, integrate, operation) => {
    guard(run);
    const { client, lifetime, close } = stagingConnection(connectionString, signal, operation);
    try {
      await client.connect();
      await client.query(`SELECT pg_advisory_lock(${key})`, [project]);
      return await integrate(
        await stagingLease(client, project, request, () => {
          lifetime.throwIfAborted();
          guard(run);
        }),
      );
    } finally {
      lifetime.removeEventListener('abort', close);
      await client.end();
    }
  };
}

function stagingConnection(connectionString: string, signal: AbortSignal, operation?: AbortSignal) {
  const client = new Client({ connectionString });
  const connection = new AbortController();
  const lifetime = AbortSignal.any(
    operation ? [signal, connection.signal, operation] : [signal, connection.signal],
  );
  lifetime.throwIfAborted();
  const close = () => void client.end().catch(() => {});
  client.on('error', (error) => connection.abort(error));
  lifetime.addEventListener('abort', close, { once: true });
  return { client, lifetime, close };
}

async function stagingLease(client: Client, project: string, request: string, guard: () => void) {
  guard();
  const {
    rows: [prior],
  } = await client.query<{ request_id: string }>(
    `SELECT request_id FROM ${pending} WHERE project=$1`,
    [project],
  );
  if (prior && prior.request_id !== request)
    throw new StagingIntegrationUnavailable('An earlier staging integration needs reconciliation');
  const values = [project, request];
  return {
    pending: Boolean(prior),
    async begin() {
      guard();
      await client.query(`INSERT INTO ${pending}(project,request_id) VALUES ($1,$2)`, values);
      guard();
    },
    async resolved() {
      guard();
      await client.query(`DELETE FROM ${pending} WHERE project=$1 AND request_id=$2`, values);
    },
  };
}
