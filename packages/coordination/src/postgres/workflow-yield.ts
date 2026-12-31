import type { Client } from 'pg';
import { workflowRequestStore as store } from './workflow-run-lanes.js';

type Owner = { remote: string; worker: string };

/** Check that a focused receipt still defends its claim on the background worker. */
export async function workflowShouldYield(
  database: Client,
  owner: Owner,
  id: string,
  focused: string,
) {
  const result = await database.query(
    `SELECT 1 FROM ${store} current
     JOIN ${store} ready ON ready.project=current.project
     WHERE current.project=$1 AND current.worker=$2 AND current.id=$3
       AND current.state='running' AND current.scoped_claim=current.id
       AND NOT current.cancellation AND current.request->>'command'='refine'
       AND ready.id=$4 AND ready.state='queued' AND NOT ready.cancellation
       AND NOT ready.documentation_only AND arcnexus_coordination.focused_work(ready.id,ready.request)
       AND arcnexus_coordination.dependencies_ready(ready.dependencies)
       AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging effect
         WHERE effect.project=current.project)`,
    [owner.remote, owner.worker, id, focused],
  );
  return Boolean(result.rowCount);
}

/** Release a finished attempt only after its root has durably acknowledged yield. */
export async function yieldWorkflowAtBoundary(
  database: Client,
  owner: Owner,
  id: string,
  cancelledOutcome: unknown,
) {
  const result = await database.query(
    `UPDATE ${store} current SET worker=NULL,
       state=CASE WHEN cancellation THEN 'finished' ELSE 'queued' END,
       outcome=CASE WHEN cancellation THEN $4::jsonb ELSE NULL END
     WHERE project=$1 AND worker=$2 AND id=$3 AND state='running' AND scoped_claim=id
       AND request->>'command'='refine'
       AND EXISTS (SELECT 1 FROM arcnexus_coordination.runs root
         JOIN arcnexus_coordination.events event ON event.project=root.project AND event.run=root.id
         WHERE root.project=current.project AND root.request_id=current.id
           AND root.task_id=current.execution AND root.parent_id IS NULL AND root.active=0
           AND root.lease::jsonb->>'worker'=$2 AND event.content::jsonb#>>'{outcome,kind}'='yielded'
           AND root.id=(SELECT max(attempt.id) FROM arcnexus_coordination.runs attempt
             WHERE attempt.project=current.project AND attempt.request_id=current.id
               AND attempt.parent_id IS NULL))
       AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging effect
         WHERE effect.project=current.project AND effect.request_id=current.id)`,
    [owner.remote, owner.worker, id, JSON.stringify(cancelledOutcome)],
  );
  if (!result.rowCount)
    throw new Error('No reconciled yield boundary is retained for this receipt');
}

/** Allow focused work alongside a background Refine while preserving other exclusive fences. */
export async function acceptsIndependentTask(database: Client, remote: string) {
  const { rows } = await database.query<{ allowed: boolean }>(
    `SELECT NOT EXISTS (
      SELECT 1 FROM ${store}
      WHERE project=$1 AND state<>'finished' AND logical_task IS NULL
        AND request->>'command' IS DISTINCT FROM 'refine'
    ) AND NOT EXISTS (
      SELECT 1 FROM arcnexus_coordination.runs AS run
      WHERE run.project=$1 AND run.active=1 AND NOT run.documentation_only AND run.request_id IS NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM arcnexus_coordination.pending_staging effect
      JOIN ${store} holder ON holder.id=effect.request_id
      WHERE effect.project=$1 AND holder.logical_task IS NULL
        AND holder.request->>'command' IS DISTINCT FROM 'refine'
    ) AS allowed`,
    [remote],
  );
  return rows[0]?.allowed ?? false;
}
