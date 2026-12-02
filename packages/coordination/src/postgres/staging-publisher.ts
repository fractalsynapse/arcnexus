import type { Client } from 'pg';
import type { GitStagingDispatch } from '../../../collaboration/src/index.js';
import { stagingBarriers } from './staging-barrier.js';

/** Keep a single publisher dispatch on the existing durable staging effect. */
export const stagingPublisherMigration = {
  id: 'coordination/protected-staging-dispatch',
  sql: `ALTER TABLE arcnexus_coordination.pending_staging
    ADD COLUMN publisher_dispatched boolean NOT NULL DEFAULT false;`,
};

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
         ON owner.project=task.project AND owner.request_id=task.id
         CROSS JOIN publication CROSS JOIN independent LEFT JOIN external ON true
         LEFT JOIN ${stagingBarriers} barrier ON barrier.project=owner.project
           AND barrier.target=publication.intent->>'target'
       WHERE effect.project=$1 AND effect.request_id=$2 AND NOT effect.publisher_dispatched
         AND task.id=effect.request_id AND task.project=effect.project
         AND task.state='running' AND task.worker=$4 AND task.scoped_claim=task.id AND NOT task.cancellation
         AND owner.id=$3 AND owner.active=1 AND owner.task_id=effect.publication_task
         AND EXISTS (SELECT 1 FROM ownership WHERE parent_id IS NULL AND task_id=task.execution)
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.events AS action
           WHERE action.project=effect.project AND action.run=owner.id AND action.content::jsonb @> $5)
         AND publication.intent @> $6::jsonb
         AND publication.intent->'verification' ?& ARRAY['tree','base','capture','acceptance','inputs']
         AND ($7::jsonb IS NULL OR (external.verification @> $7::jsonb
           AND external.verification->'reviewDecision' IN ('"APPROVED"'::jsonb,'null'::jsonb)))
         AND independent.verdict @> $8::jsonb
         AND independent.candidate->>'digest'=publication.intent->>'candidate'
         AND independent.verdict->'verification'=publication.intent->'verification'
         AND ((barrier.target IS NULL AND publication.intent->>'correction' IS NULL) OR (
           barrier.receipt=task.id AND barrier.task=owner.task_id
           AND barrier.landing=publication.intent#>>'{correction,landing}' AND barrier.issue=publication.intent->>'issue'
           AND barrier.failure=publication.intent#>>'{correction,failure}'
           AND publication.intent->>'parent'=publication.intent#>>'{correction,base}'
           AND EXISTS (SELECT 1 FROM retained WHERE observation#>>'{stagingCorrection,failure}'=barrier.failure)
         ))`;

/** Claim the exact Git effect after checking journaled intent and native review on its receipt. */
export async function claimGitStagingDispatch(
  database: Client,
  dispatch: GitStagingDispatch,
  externalReviewRequired: boolean,
) {
  const { receipt, run, worker, publication, review } = dispatch;
  if (externalReviewRequired && !review) return false;
  const { remote, target, expectedTarget: parent } = publication;
  const { reviewedSource: head, tree: candidate } = publication;
  const { rowCount } = await database.query(claimStatement, [
    remote,
    receipt,
    run,
    worker,
    JSON.stringify({ gitPublication: publication }),
    JSON.stringify({
      head,
      parent,
      candidate,
      target,
      verification: { tree: candidate, base: parent },
    }),
    externalReviewRequired ? JSON.stringify({ head, pr: review }) : null,
    JSON.stringify({ kind: 'accepted', candidate }),
  ]);
  return rowCount === 1;
}
