import type { Client } from 'pg';

/** Keep a single publisher dispatch on the existing durable staging effect. */
export const stagingPublisherMigration = {
  id: 'coordination/protected-staging-dispatch',
  sql: `ALTER TABLE arcnexus_coordination.pending_staging
    ADD COLUMN publisher_dispatched boolean NOT NULL DEFAULT false;`,
};

export interface StagingDispatch {
  remote: string;
  receipt: string;
  run: number;
  worker: string;
  pr: string;
  head: string;
  parent: string;
  candidate: string;
  target: string;
  branch: string;
}

const claimStatement = `UPDATE arcnexus_coordination.pending_staging AS effect
       SET publisher_dispatched=true
       FROM arcnexus_coordination.workflow_requests AS task
       JOIN arcnexus_coordination.runs AS owner
         ON owner.project=task.project AND owner.request_id=task.id
       WHERE effect.project=$1 AND effect.request_id=$2 AND NOT effect.publisher_dispatched
         AND task.id=effect.request_id AND task.project=effect.project
         AND task.state='running' AND task.worker=$4 AND NOT task.cancellation
         AND owner.id=$3 AND owner.active=1 AND owner.task_id=task.execution
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.events AS action
           WHERE action.project=effect.project AND action.run=owner.id AND action.content::jsonb @> $5)
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.events AS evidence
           WHERE evidence.project=effect.project AND evidence.run=owner.id AND evidence.content::jsonb @> $7)
         AND (SELECT event.content::jsonb->'publication' FROM arcnexus_coordination.events AS event
           JOIN arcnexus_coordination.runs AS history ON history.project=event.project AND history.id=event.run
           WHERE event.project=effect.project AND history.request_id=effect.request_id
             AND history.task_id=owner.task_id AND event.content::jsonb ? 'publication'
           ORDER BY event.id DESC FETCH FIRST ROW ONLY) @> $6::jsonb`;

/** Consume the active receipt's recorded merge authority once, before any external effect. */
export async function claimStagingDispatch(database: Client, dispatch: StagingDispatch) {
  const { remote, receipt, run, worker, pr, head, parent, candidate, target, branch } = dispatch;
  const { rowCount } = await database.query(claimStatement, [
    remote,
    receipt,
    run,
    worker,
    JSON.stringify({ publicationAction: 'merge', pr, head, parent }),
    JSON.stringify({
      head,
      parent,
      candidate,
      target,
      branch,
      verification: { tree: candidate, base: parent },
    }),
    JSON.stringify({ publicationVerification: { pr, head, reviewDecision: 'APPROVED' } }),
  ]);
  return rowCount === 1;
}
