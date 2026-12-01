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

const claimStatement = `WITH RECURSIVE ownership AS (
       SELECT id,parent_id,task_id,project,lease,request_id FROM arcnexus_coordination.runs
       WHERE id=$3 AND project=$1 AND request_id=$2 AND active=1
       UNION ALL
       SELECT parent.id,parent.parent_id,parent.task_id,parent.project,parent.lease,parent.request_id
       FROM arcnexus_coordination.runs AS parent JOIN ownership AS child
         ON parent.project=child.project AND parent.id=child.parent_id AND parent.lease=child.lease
         AND parent.request_id=child.request_id AND parent.active=1
       ), retained AS (
         SELECT event.id,event.run,event.content::jsonb AS observation
         FROM arcnexus_coordination.events AS event
         JOIN arcnexus_coordination.runs AS history ON history.project=event.project AND history.id=event.run
         JOIN ownership AS writer ON writer.id=$3 AND history.task_id=writer.task_id
         WHERE event.project=$1 AND history.request_id=$2
       ), publication AS (
         SELECT observation->'publication' AS intent FROM retained WHERE observation ? 'publication'
         ORDER BY id DESC FETCH FIRST ROW ONLY
       ), independent AS (
         SELECT observation->'verdict' AS verdict,observation->'candidate' AS candidate
         FROM retained WHERE observation ? 'verdict' ORDER BY id DESC FETCH FIRST ROW ONLY
       ), external AS (
         SELECT observation->'publicationVerification' AS verification FROM retained WHERE run=$3
         AND (observation ? 'publicationVerification' OR observation ? 'publicationVerificationPending')
         ORDER BY id DESC FETCH FIRST ROW ONLY
       )
       UPDATE arcnexus_coordination.pending_staging AS effect
       SET publisher_dispatched=true
       FROM arcnexus_coordination.workflow_requests AS task
       JOIN arcnexus_coordination.runs AS owner
         ON owner.project=task.project AND owner.request_id=task.id,
         publication, independent, external
       WHERE effect.project=$1 AND effect.request_id=$2 AND NOT effect.publisher_dispatched
         AND task.id=effect.request_id AND task.project=effect.project
         AND task.state='running' AND task.worker=$4 AND task.scoped_claim=task.id AND NOT task.cancellation
         AND owner.id=$3 AND owner.active=1 AND owner.task_id=effect.publication_task
         AND EXISTS (SELECT 1 FROM ownership WHERE parent_id IS NULL AND task_id=task.execution)
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.events AS action
           WHERE action.project=effect.project AND action.run=owner.id AND action.content::jsonb @> $5)
         AND publication.intent @> $6::jsonb
         AND publication.intent->'verification' ?& ARRAY['tree','base','capture','acceptance','inputs']
         AND external.verification @> $7::jsonb
         AND external.verification->'reviewDecision' IN ('"APPROVED"'::jsonb,'null'::jsonb)
         AND independent.verdict @> $8::jsonb
         AND independent.candidate->>'digest'=publication.intent->>'candidate'
         AND independent.verdict->'verification'=publication.intent->'verification'`;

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
    JSON.stringify({ pr, head }),
    JSON.stringify({ kind: 'accepted', candidate }),
  ]);
  return rowCount === 1;
}
