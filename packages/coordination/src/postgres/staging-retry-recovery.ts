import type { Client } from 'pg';
import {
  missingStagingPolicy,
  recoveryPublication,
  stagingRecovery,
  type RecoveryDeployment,
  type RecoveryPublication,
} from '../staging-recovery.js';
import type { WorkflowReceipt } from './workflow-receipt-types.js';
import { retainedStagingEffect, workflowReceiptColumns } from './workflow-receipt-query.js';
import { workflowRequestStore as store } from './workflow-run-lanes.js';

type Caller = { remote: string; principal: string };
export type PolicyCheckpoint = {
  kind: 'staging-policy';
  receipt: WorkflowReceipt;
  publication: RecoveryPublication;
  deployment?: RecoveryDeployment;
  deferred: boolean;
};

const eligible = `workflow_requests.project=$1 AND principal=$2
  AND workflow_requests.id=$3 AND version=$4::bigint AND state='finished' AND gate IS NULL
  AND NOT workflow_requests.documentation_only AND logical_task IS NOT NULL
  AND request->>'command'='task_run' AND NOT (request ? 'contributor')
  AND NOT (${retainedStagingEffect})
  AND (CASE WHEN continuation ? 'stagingRecovery' THEN EXISTS (
    SELECT 1 FROM arcnexus_coordination.runs prior
    JOIN arcnexus_coordination.events notice ON notice.project=prior.project AND notice.run=prior.id
    WHERE prior.project=workflow_requests.project AND prior.request_id=workflow_requests.id
      AND prior.task_id=workflow_requests.execution AND prior.parent_id IS NULL AND prior.active=0
      AND notice.content::jsonb->'stagingRecoveryDeferred'=workflow_requests.continuation->'stagingRecovery'
  ) ELSE outcome->>'resume'='staging' END)`;

function receiptIdentity(caller: Caller, receipt: WorkflowReceipt) {
  return [caller.remote, caller.principal, receipt.id, receipt.version];
}

const retainedPolicyHold = `WITH observed AS (
      SELECT e.id,e.content::jsonb AS event,COALESCE(continuation ? 'stagingRecovery',false) AS deferred
      FROM ${store}
      JOIN arcnexus_coordination.runs r ON r.project=workflow_requests.project
        AND r.request_id=workflow_requests.id AND r.task_id=workflow_requests.execution
        AND r.parent_id IS NULL AND r.active=0
      JOIN arcnexus_coordination.events e ON e.project=r.project AND e.run=r.id
      WHERE ${eligible}
    ), retained AS (
      SELECT deferred,event->'publication' AS publication FROM observed
      WHERE event ? 'publication' ORDER BY id DESC LIMIT 1
    )
    SELECT deferred,publication FROM retained
    WHERE EXISTS (SELECT 1 FROM observed WHERE event->>'confirmed'=publication->>'head')
      AND EXISTS (SELECT 1 FROM observed WHERE event#>>'{publicationHold,head}'=publication->>'head'
        AND event#>>'{publicationHold,candidate}'=publication->>'candidate'
        AND event#>>'{publicationHold,branch}'=publication->>'branch'
        AND (event#>>'{publicationHold,code}'='missing-staging-policy'
          OR event#>>'{publicationHold,requiredAction}'=$5))
      AND NOT EXISTS (SELECT 1 FROM observed WHERE event ?| ARRAY['gitReview','gitPublication','gitLandingConfirmed','protectedStagingIntegrated'])`;

/** Discover only an exact pre-dispatch hold supported by trusted journal observations. */
export async function missingPolicyCheckpoint(
  database: Client,
  caller: Caller,
  receipt: WorkflowReceipt,
) {
  const { rows } = await database.query<{ publication: unknown; deferred: boolean }>(
    retainedPolicyHold,
    [
      ...receiptIdentity(caller, receipt),
      'Observe the staging check policy: Error: ' + missingStagingPolicy,
    ],
  );
  const parsed = recoveryPublication.safeParse(rows[0]?.publication);
  if (parsed.success && receipt.runtime && parsed.data.parent === receipt.revision)
    return {
      kind: 'staging-policy',
      receipt,
      deferred: rows[0]!.deferred,
      publication: parsed.data,
    } satisfies PolicyCheckpoint;
}

/** Bind the same finished receipt to the authorized recovery runtime in one fenced update. */
export async function queuePolicyRecovery(
  database: Client,
  caller: Caller,
  checkpoint: PolicyCheckpoint,
) {
  const { receipt, deployment, publication } = checkpoint;
  if (!deployment || deployment.revision === receipt.revision) return;
  const recovery = stagingRecovery.parse({
    ...deployment,
    publication,
    receipt: receipt.id,
    execution: receipt.execution,
    version: receipt.version,
    prior: { revision: receipt.revision, runtime: receipt.runtime },
  });
  const { rows } = await database.query<WorkflowReceipt>(
    `UPDATE ${store} SET state='queued',outcome=NULL,cancellation=false,scoped_claim=NULL,
       continuation=COALESCE(continuation,'{}'::jsonb) || jsonb_build_object('stagingRecovery',$5::jsonb)
     WHERE ${eligible} RETURNING ${workflowReceiptColumns}`,
    [...receiptIdentity(caller, receipt), JSON.stringify(recovery)],
  );
  return rows[0];
}
