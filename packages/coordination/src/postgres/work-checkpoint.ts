import type { Client } from 'pg';
import type { GitWorkDispatch } from '../../../collaboration/src/index.js';

const authorize = `
  SELECT 1
  FROM arcnexus_coordination.workflow_requests receipt
  JOIN arcnexus_coordination.runs run
    ON run.project=receipt.project AND run.request_id=receipt.id
  JOIN LATERAL (
    SELECT content::jsonb->'gitWorkCheckpoint' AS value
    FROM arcnexus_coordination.events
    WHERE project=run.project AND events.run=run.id AND content::jsonb ? 'gitWorkCheckpoint'
    ORDER BY id DESC FETCH FIRST ROW ONLY
  ) AS dispatch ON true
  WHERE receipt.project=$1 AND receipt.id=$2 AND receipt.worker=$3
    AND receipt.state='running' AND receipt.scoped_claim=receipt.id AND NOT receipt.cancellation
    AND run.id=$4 AND run.active=1 AND dispatch.value=$5::jsonb
    AND EXISTS (
      SELECT 1 FROM arcnexus_coordination.events e
      JOIN arcnexus_coordination.runs history ON history.project=e.project AND history.id=e.run
      WHERE history.project=run.project AND history.request_id=receipt.id
        AND history.task_id=run.task_id
        AND e.content::jsonb->>'branch'=$6 AND e.content::jsonb ? 'workspace'
    )
    AND EXISTS (
      SELECT 1 FROM arcnexus_coordination.events e
      JOIN arcnexus_coordination.runs history ON history.project=e.project AND history.id=e.run
      WHERE history.project=run.project AND history.task_id=run.task_id
        AND e.content::jsonb->'checkpoint'->>'head'=$7
    )`;

/** Verify the exact retained work ref and head for the active trusted Host receipt. */
export async function allowsGitWorkCheckpoint(
  database: Client,
  { checkpoint, receipt, run, worker }: Omit<GitWorkDispatch, 'pack'>,
) {
  const result = await database.query(authorize, [
    checkpoint.remote,
    receipt,
    worker,
    run,
    JSON.stringify(checkpoint),
    checkpoint.branch,
    checkpoint.head,
  ]);
  return result.rowCount === 1;
}
