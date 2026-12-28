import { createInterface } from 'node:readline';
import { Client } from 'pg';
import {
  receiptRounds,
  sendFrame,
  type SessionRequest,
  type SessionResult,
} from './session-protocol.js';

const fields = {
  runs: 'id,goal_id,task_id,goal,active,lease,parent_id',
  rounds: 'id,inventory,finished,namespace',
  events: 'id,run,content,recorded_at',
};

const input = createInterface({ input: process.stdin });
let database: Client | undefined;

type Opening = Extract<SessionRequest, { kind: 'open' }>;

async function open({ connectionString, project, worker, request }: Opening) {
  database = new Client({ connectionString });
  database.once('error', () => input.close());
  await database.connect();
  const projectJoined = await database.query(
    'SELECT project FROM arcnexus_coordination.hosted_projects WHERE project=$1',
    [project],
  );
  if (!projectJoined.rowCount) throw new Error('Hosted project cutover has not been verified');
  await database.query(
    "SELECT set_config('arcnexus.project',$1,false), set_config('arcnexus.worker',$2,false), set_config('arcnexus.execution_request',$3,false)",
    [project, worker, request ?? ''],
  );
  const independent = request && (await checkReceipt(database, project, worker, request));
  for (const [table, columns] of Object.entries(fields)) {
    await database.query(`
      CREATE TEMP VIEW ${table} AS SELECT ${columns} FROM arcnexus_coordination.${table}
      WHERE project=current_setting('arcnexus.project')
      ${independent ? executionFilter(table) : table === 'rounds' ? `AND NOT starts_with(namespace, '${receiptRounds}')` : ''} WITH CHECK OPTION
    `);
  }
}

async function checkReceipt(database: Client, project: string, worker: string, request: string) {
  const {
    rows: [claim],
  } = await database.query<{ independent: boolean }>(
    `SELECT logical_task IS NOT NULL AS independent FROM arcnexus_coordination.workflow_requests
     WHERE project=$1 AND worker=$2 AND id=$3 AND state='running' AND scoped_claim=id
       AND (logical_task IS NOT NULL OR arcnexus_coordination.exclusive_publication(request,continuation))`,
    [project, worker, request],
  );
  if (!claim) throw new Error('The Host has no claim for this execution');
  return claim.independent;
}

function executionFilter(table: string) {
  const request = "current_setting('arcnexus.execution_request')::uuid";
  if (table === 'runs') return 'AND request_id=' + request;
  if (table === 'events')
    return `AND EXISTS (SELECT 1 FROM arcnexus_coordination.runs r
      WHERE r.project=events.project AND r.id=events.run AND r.request_id=${request})`;
  return `AND starts_with(namespace, '${receiptRounds}' || ${request}::text || ':')`;
}

async function handle(message: SessionRequest): Promise<SessionResult> {
  if (message.kind === 'open') {
    await open(message);
    return { rows: [], changes: 0 };
  }
  if (!database) throw new Error('PostgreSQL writer session is unavailable');
  if (message.kind === 'close') return { rows: [], changes: 0 };
  const started = performance.now();
  const result = await database.query(message.sql, message.values);
  return {
    rows: result.rows,
    changes: result.rowCount ?? 0,
    databaseMs: performance.now() - started,
  };
}

try {
  for await (const frame of input) {
    const message = JSON.parse(frame) as SessionRequest;
    try {
      sendFrame(1, { ok: true, result: await handle(message) });
      if (message.kind === 'close') break;
    } catch (error) {
      sendFrame(1, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
} finally {
  if (database) await database.end();
}
