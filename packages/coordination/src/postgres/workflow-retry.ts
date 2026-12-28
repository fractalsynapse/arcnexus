import type { Client } from 'pg';
import {
  missingPolicyCheckpoint,
  queuePolicyRecovery,
  type PolicyCheckpoint,
} from './staging-retry-recovery.js';
import type { ArchitectureContinuation } from '../architecture-continuation.js';
import { hostedWriterExited } from './reconcile.js';
import { readImportedTimeline } from './read-timeline.js';
import {
  pendingStagingRetry,
  retainedStagingEffect,
  workflowReceiptColumns,
} from './workflow-receipt-query.js';
import type { WorkflowReceipt } from './workflow-receipt-types.js';
import { workflowRequestStore } from './workflow-run-lanes.js';

export type RetryCaller = { remote: string; principal: string };
export type RetryCheckpoint =
  | ({ receipt: WorkflowReceipt } & (
      | { kind: 'staging' | 'activity' | 'admission' }
      | { kind: 'architecture'; continuation: ArchitectureContinuation }
    ))
  | PolicyCheckpoint;

const newestExecution = `NOT EXISTS (SELECT 1 FROM ${workflowRequestStore} successor
  WHERE successor.project=workflow_requests.project AND successor.execution=workflow_requests.execution
    AND successor.ordinal>workflow_requests.ordinal AND NOT successor.documentation_only)`;

const versioned = `project=$1 AND principal=$2 AND id=$3 AND version=$4::bigint AND NOT documentation_only`;
const selectable = `${versioned} AND state='finished' AND gate IS NULL`;
const deferred = `${versioned} AND state='waiting' AND gate IS NOT NULL AND reply IS NOT NULL
  AND worker IS NULL AND NOT cancellation AND outcome->>'kind'='blocked'`;

const reconcileRetained = `CASE WHEN (${retainedStagingEffect})
  THEN continuation || '{"reconcileStaging":true}'::jsonb ELSE continuation - 'reconcileStaging' END`;

const retryOutcome = `(outcome->>'kind'='failed' OR
  (outcome->>'kind'='round' AND outcome->>'completed'='false'
    AND outcome->'goals'->-1->'outcome'->>'kind'='failed'))`;

export const rejectedGuide = 'Independent review rejected the exact approved guide.';
const reviewOutcome = `(request->>'command'='architecture_update' AND NOT cancellation AND outcome->>'kind'='blocked' AND outcome->>'reason'='${rejectedGuide}' AND NOT (${retainedStagingEffect}))`;
const legacyAppServerDisconnect = 'Codex App Server disconnected';
const architectureRetryOutcome = `(${retryOutcome} OR
  (request->>'command'='architecture_update' AND (
    outcome->>'kind'='invalid' OR (NOT cancellation
      AND outcome->>'kind'='cancelled' AND outcome->>'reason'='${legacyAppServerDisconnect}'))))`;

async function heldAdmission(
  database: Client,
  caller: RetryCaller,
  receipt: WorkflowReceipt,
): Promise<RetryCheckpoint | undefined> {
  const result = await database.query(
    `SELECT 1 FROM ${workflowRequestStore} WHERE ${deferred}`,
    selection(caller, receipt),
  );
  if (result.rowCount) return { kind: 'admission', receipt };
}

/** Verify the selected receipt has an owned checkpoint that its current Host can restore. */
export async function readRetryCheckpoint(
  database: Client,
  caller: RetryCaller,
  receipt: WorkflowReceipt,
  review = false,
): Promise<RetryCheckpoint | undefined> {
  if (receipt.state === 'waiting' && !review) return heldAdmission(database, caller, receipt);
  if (receipt.state !== 'finished' || receipt.gate) return;
  return finishedCheckpoint(database, caller, receipt, review);
}

async function finishedCheckpoint(
  database: Client,
  caller: RetryCaller,
  receipt: WorkflowReceipt,
  review: boolean,
): Promise<RetryCheckpoint | undefined> {
  const policy = await missingPolicyCheckpoint(database, caller, receipt);
  if (policy) return policy;
  if (receipt.reconcilable) return { kind: 'staging', receipt };
  if (!receipt.execution) return;
  const {
    rows: [selected],
  } = await database.query<{ command: string; outcomeKind: string }>(
    `SELECT request->>'command' AS command, outcome->>'kind' AS "outcomeKind"
       FROM ${workflowRequestStore}
     WHERE ${selectable} AND ${newestExecution} AND ${review ? reviewOutcome : architectureRetryOutcome}`,
    selection(caller, receipt),
  );
  if (!selected?.command) return;
  if (selected.command === 'architecture_update') {
    const { continuation, delivery } = await architecturePosition(
      database,
      caller.remote,
      receipt.execution,
    );
    if (continuation) return { kind: 'architecture', receipt, continuation };
    if (delivery || selected.outcomeKind === 'invalid') return;
  }
  if (await retainedCheckpoint(database, caller, receipt)) return { kind: 'activity', receipt };
}

/** Resume only on the exact receipt generation that supplied the checkpoint. */
export async function queueRetry(
  database: Client,
  caller: RetryCaller,
  checkpoint: RetryCheckpoint,
  reviewTree?: string,
) {
  if (checkpoint.kind === 'admission') return retryAdmission(database, caller, checkpoint.receipt);
  return queueDelivery(database, caller, checkpoint, reviewTree);
}

async function retryAdmission(database: Client, caller: RetryCaller, receipt: WorkflowReceipt) {
  const { rows } = await database.query<WorkflowReceipt>(
    `UPDATE ${workflowRequestStore} SET state='queued',outcome=NULL WHERE ${deferred} RETURNING ${workflowReceiptColumns}`,
    selection(caller, receipt),
  );
  return rows[0];
}

async function queueDelivery(
  database: Client,
  caller: RetryCaller,
  checkpoint: RetryCheckpoint,
  reviewTree?: string,
) {
  if (checkpoint.kind === 'staging-policy')
    return queuePolicyRecovery(database, caller, checkpoint);
  const continuation =
    checkpoint.kind === 'architecture'
      ? JSON.stringify({ ...checkpoint.continuation, reviewTree })
      : null;
  const ordinary = checkpoint.kind === 'architecture' ? architectureRetryOutcome : retryOutcome;
  const outcome = reviewTree ? reviewOutcome : ordinary;
  const gate =
    checkpoint.kind === 'staging' ? pendingStagingRetry : newestExecution + ' AND ' + outcome;
  const retained = checkpoint.kind === 'staging' ? reconcileRetained : 'continuation';
  const { rows } = await database.query<WorkflowReceipt>(
    `UPDATE ${workflowRequestStore}
     SET state='queued',outcome=NULL,cancellation=false,scoped_claim=NULL,
       continuation=CASE WHEN $5::jsonb IS NULL THEN ${retained} ELSE $5::jsonb ||
         jsonb_build_object('source',COALESCE(continuation->>'source',id::text),'scopeReceipt',
           CASE WHEN continuation ? 'scopeReceipt' THEN continuation->'scopeReceipt'
             WHEN scoped_claim=id THEN to_jsonb(id) ELSE 'null'::jsonb END)
         END
     WHERE ${selectable} AND (${gate}) RETURNING ${workflowReceiptColumns}`,
    [...selection(caller, checkpoint.receipt), continuation],
  );
  return rows[0];
}

function selection(caller: RetryCaller, receipt: WorkflowReceipt) {
  return [caller.remote, caller.principal, receipt.id, receipt.version];
}

/** Match a durable admission or plan under this exact inactive writer and its descendants. */
async function retainedCheckpoint(database: Client, caller: RetryCaller, receipt: WorkflowReceipt) {
  const { rowCount } = await database.query(
    `WITH RECURSIVE attempts AS (
       SELECT id,task_id FROM arcnexus_coordination.runs
       WHERE project=$1 AND request_id=$2 AND task_id=$3 AND parent_id IS NULL AND active=0
       UNION
       SELECT child.id,child.task_id FROM arcnexus_coordination.runs AS child
       JOIN attempts AS parent ON child.parent_id=parent.id
       WHERE child.project=$1 AND child.request_id=$2 AND child.active=0
     ), latest AS (
       SELECT DISTINCT ON (attempts.task_id) attempts.task_id,
         terminal.content::jsonb#>>'{outcome,kind}' AS kind
       FROM attempts
       JOIN arcnexus_coordination.events AS terminal ON terminal.project=$1 AND terminal.run=attempts.id
       WHERE terminal.content::jsonb ? 'outcome'
       ORDER BY attempts.task_id, attempts.id DESC, terminal.id DESC
     )
     SELECT 1 FROM attempts
     JOIN latest ON latest.task_id=attempts.task_id AND latest.kind='failed'
     JOIN arcnexus_coordination.events AS recorded ON recorded.project=$1 AND recorded.run=attempts.id
     WHERE jsonb_typeof(recorded.content::jsonb->'baseRevision')='string'
        OR jsonb_typeof(recorded.content::jsonb->'plan')='object'
     LIMIT 1`,
    [caller.remote, receipt.id, receipt.execution],
  );
  return Boolean(rowCount);
}

/** Prevent generic retry from skipping validation of a retained approved delivery. */
async function architecturePosition(database: Client, remote: string, execution: string) {
  const { events } = await readImportedTimeline(database, remote, execution);
  const frames = events.filter((frame) => frame.taskID === execution && frame.parent === undefined);
  const delivery = frames.some(
    ({ observation }) =>
      observation && typeof observation === 'object' && 'architectureDelivery' in observation,
  );
  const checkpoint = approvedArchitecture(frames);
  return { delivery, continuation: checkpoint && { ...checkpoint, execution } };
}

function approvedArchitecture(events: readonly { observation: unknown; run: number }[]) {
  let delivery: { proposal: string; baseline: string } | undefined;
  let afterRun: number | undefined;
  let decision: { action?: string; id?: string; baseline?: string } | undefined;
  for (const { observation, run } of events) {
    const event = observation as {
      architectureDecision?: typeof decision;
      architectureDelivery?: string;
      outcome?: { kind?: string; reason?: string };
    } | null;
    if (event?.architectureDecision) {
      decision = event.architectureDecision;
      if (decision.action !== 'approve' || decision.id !== delivery?.proposal) delivery = undefined;
    }
    const proposal = event?.architectureDelivery;
    if (proposal && decision?.action === 'approve' && decision.id === proposal && decision.baseline)
      delivery = { proposal, baseline: decision.baseline };
    const kind = event?.outcome?.kind;
    // A failed preflight on a later admission has no newer delivery checkpoint.
    const preservesCheckpoint = kind === 'invalid' && delivery && afterRun !== undefined;
    if (resumable(kind, event?.outcome?.reason)) afterRun = run;
    else if (kind && kind !== 'blocked' && !preservesCheckpoint) {
      delivery = undefined;
      afterRun = undefined;
    }
  }
  if (delivery && afterRun !== undefined) return { ...delivery, afterRun };
}

/** Recognize the former disconnect diagnostic in retained terminal observations. */
function workerExitReason(reason: string | undefined) {
  return reason === hostedWriterExited || reason === legacyAppServerDisconnect;
}

function resumable(kind?: string, reason?: string) {
  return (
    kind === 'failed' ||
    (kind === 'cancelled' && workerExitReason(reason)) ||
    (kind === 'blocked' && reason === rejectedGuide)
  );
}
