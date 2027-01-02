import type { Context } from 'cordis';
import { Client } from 'pg';
import { agentCapacityChannel, projectAgentLimit } from '../../../catalog/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { workflowReceiptChannel } from './workflow-receipts-schema.js';
import { subscribeWorkflowRequests } from './workflow-notices.js';

interface Assignment {
  connectionString: string;
  remote: string;
  request: string;
  worker: string;
}
export interface AgentAdmission {
  limits?(signal: AbortSignal): AsyncIterable<number>;
  run<T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
    waiting?: () => void,
  ): Promise<T>;
}

declare module 'cordis' {
  interface Context {
    agentAdmission: AgentAdmission;
  }
}

const key = "hashtextextended('arcnexus/active-agents/' || $1,0)";

/** Count only shared session locks on this project's key in this database. */
async function occupy(client: Client, remote: string) {
  await client.query('SELECT pg_advisory_lock_shared(' + key + ')', [remote]);
  const { rows } = await client.query<{ active: string }>(`
 SELECT count(*) AS active FROM pg_locks AS peers
 JOIN pg_locks AS mine USING(database,classid,objid,objsubid,mode,locktype)
 WHERE mine.pid=pg_backend_pid() AND mine.locktype='advisory'
 AND mine.mode='ShareLock' AND mine.granted AND peers.granted`);
  const count = Number(rows[0]?.active);
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Cannot validate agent capacity');
  return count;
}

async function release(client: Client, remote: string) {
  await client.query('SELECT pg_advisory_unlock_shared(' + key + ')', [remote]);
}

/** Serialize the admission decision only. A crash releases the shared lock with the connection. */
async function attempt(client: Client, { remote, worker, request }: Assignment) {
  await client.query('BEGIN');
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('arcnexus/admit-agent/' || $1,0))",
    [remote],
  );
  const claim = await client.query(
    `SELECT 1 FROM arcnexus_coordination.workflow_requests
  WHERE project=$1 AND worker=$2 AND id=$3 AND state='running' AND NOT cancellation`,
    [remote, worker, request],
  );
  if (!claim.rowCount) throw Error('Agent activation requires a current worker claim');
  const count = await occupy(client, remote);
  const admitted = count <= (await projectAgentLimit(client, remote));
  if (!admitted) await release(client, remote);
  await client.query('COMMIT');
  return admitted;
}

/** Listen before the first attempt. No polling interval or new deadline is introduced. */
async function enter(client: Client, owner: Assignment, signal: AbortSignal, waiting?: () => void) {
  const updates = await subscribeWorkflowRequests(client, owner.remote, signal, [
    agentCapacityChannel,
    workflowReceiptChannel,
  ]);
  try {
    while (true) {
      signal.throwIfAborted();
      if (await attempt(client, owner)) return;
      waiting?.();
      await updates.next();
    }
  } finally {
    await updates.return?.();
  }
}

async function vacate(client: Client, remote: string) {
  await release(client, remote);
  await client.query('SELECT pg_notify($1,$2)', [agentCapacityChannel, textDigest(remote)]);
}

/** Subscribe before reading so a concurrent settings change cannot strand queued work. */
async function* limits(owner: Assignment, signal: AbortSignal) {
  const client = new Client({ connectionString: owner.connectionString });
  try {
    await client.connect();
    const updates = await subscribeWorkflowRequests(
      client,
      owner.remote,
      signal,
      agentCapacityChannel,
    );
    try {
      let prior: number | undefined;
      while (true) {
        signal.throwIfAborted();
        const limit = await projectAgentLimit(client, owner.remote);
        if (limit !== prior) {
          prior = limit;
          yield limit;
        }
        await updates.next();
      }
    } finally {
      await updates.return?.();
    }
  } finally {
    await client.end();
  }
}

function admission(owner: Assignment): AgentAdmission {
  return {
    limits: (signal) => limits(owner, signal),
    async run(signal, work, waiting) {
      signal.throwIfAborted();
      const client = new Client({ connectionString: owner.connectionString });
      const control = new AbortController();
      const live = AbortSignal.any([signal, control.signal]);
      client.on('error', (cause) => control.abort(cause));
      client.once('end', () => control.abort(Error('Agent capacity connection lost')));
      try {
        await client.connect();
        await enter(client, owner, live, waiting);
        try {
          live.throwIfAborted();
          const result = await work(live);
          live.throwIfAborted();
          return result;
        } finally {
          await vacate(client, owner.remote);
        }
      } finally {
        control.abort();
        await client.end();
      }
    },
  };
}

/** Bind trusted assignment credentials outside the agent and its MCP relay. */
export function agentAdmissionPlugin(owner: Assignment) {
  return {
    apply(ctx: Context) {
      ctx.provide('agentAdmission', admission(owner));
    },
  };
}
