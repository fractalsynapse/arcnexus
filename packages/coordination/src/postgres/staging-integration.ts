import { Client } from 'pg';
import type { JournalStore } from '../journal-store.js';
import { StagingIntegrationUnavailable } from '../staging-integration.js';
import { pendingStaging as pending, StagingBarriers } from './staging-barrier.js';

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
        await stagingLease(client, project, request, run, () => {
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

async function stagingLease(
  client: Client,
  project: string,
  request: string,
  run: number,
  guard: () => void,
) {
  guard();
  const {
    rows: [active],
  } = await client.query<{ task_id: string }>(
    'SELECT task_id FROM arcnexus_coordination.runs WHERE project=$1 AND request_id=$2 AND id=$3 AND active=1',
    [project, request, run],
  );
  if (!active)
    throw new StagingIntegrationUnavailable('The publishing run no longer owns the receipt');
  const {
    rows: [prior],
  } = await client.query<{ request_id: string; publication_task: string }>(
    `SELECT request_id,publication_task FROM ${pending} WHERE project=$1`,
    [project],
  );
  if (prior && (prior.request_id !== request || prior.publication_task !== active.task_id))
    throw new StagingIntegrationUnavailable('An earlier staging integration needs reconciliation');
  return publicationMarker(client, [project, request, active.task_id], Boolean(prior), guard);
}

function publicationMarker(
  client: Client,
  values: [project: string, receipt: string, task: string],
  unfinished: boolean,
  guard: () => void,
) {
  return Object.assign(new StagingBarriers(client, values, guard), {
    pending: unfinished,
    async begin() {
      guard();
      await client.query(
        `INSERT INTO ${pending}(project,request_id,publication_task) VALUES ($1,$2,$3)`,
        values,
      );
      guard();
    },
    releaseUnclaimed: () => releaseMarker(client, values, guard, true),
    async resolved() {
      await releaseMarker(client, values, guard, false);
    },
  });
}

/** Delete only this task's marker and compete atomically with an incoming publisher claim. */
async function releaseMarker(
  client: Client,
  values: [string, string, string],
  guard: () => void,
  unclaimed: boolean,
) {
  guard();
  const condition = unclaimed ? ' AND NOT publisher_dispatched' : '';
  const { rowCount } = await client.query(
    `DELETE FROM ${pending} WHERE project=$1 AND request_id=$2 AND publication_task=$3` + condition,
    values,
  );
  return rowCount === 1;
}
