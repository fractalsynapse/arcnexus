import { cancellation, failedTask, matchingStop } from './expired-task.js';
import * as checkpoints from './confirmed-contribution.js';
import type { Client } from 'pg';
import { z } from 'zod';
import { runtimeImageSchema } from '../../../foundation/src/runtime-image.js';
import { lockHostedProject } from './session-schema.js';
import { retainedStagingEffect, workflowReceiptColumns } from './workflow-receipt-query.js';
import type { WorkflowReceipt } from './workflow-receipt-types.js';
import { readRetryCheckpoint, queueRetry, rejectedGuide } from './workflow-retry.js';
import { workflowRequestStore } from './workflow-run-lanes.js';

export const planRuntimeApproval = z.strictObject({
  receipt: z.uuid(),
  operator: z.string().trim().min(1),
  execution: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  version: z.string().regex(/^\d+$/),
  previous: runtimeImageSchema,
  replacement: runtimeImageSchema,
  approval: z.strictObject({ by: z.string().trim().min(1), statement: z.string().trim().min(1) }),
});

const landedApproval = planRuntimeApproval.extend({
  landing: z.strictObject({
    commit: planRuntimeApproval.shape.revision,
    tree: planRuntimeApproval.shape.revision,
    target: z.string().min(1),
  }),
});
const checkpoint = z.strictObject({
  branch: z.string().min(1),
  head: planRuntimeApproval.shape.revision,
});
const contribution = checkpoint.extend({ node: z.string().min(1) }).optional();
const blockedSupplier = z.strictObject({
  milestone: z.string().min(1),
  owner: z.string().min(1),
  step: z.string().min(1),
  reason: z.string().min(1),
});
const blockedRevision = blockedSupplier.omit({ step: true, reason: true }).extend({
  requester: z.string().min(1),
  criterion: z.string().min(1),
  diagnostic: z.string().min(1),
});
const repeatedFinding = 'Director repeated an unchanged validation finding: ';
export const taskRuntimeApproval = z.union([
  planRuntimeApproval.extend({
    checkpoint,
    gate: planRuntimeApproval.shape.execution,
    contribution,
  }),
  planRuntimeApproval.extend({ checkpoint, cancelledTask: cancellation }),
  planRuntimeApproval.extend({ checkpoint, blockedSupplier }),
  planRuntimeApproval.extend({ checkpoint, blockedRevision }),
  planRuntimeApproval.extend({
    checkpoint,
    blockedVerification: z.strictObject({
      id: planRuntimeApproval.shape.execution,
      revision: planRuntimeApproval.shape.revision,
      diagnostic: z
        .string()
        .regex(/^Approved verification changes retained evidence for [^/\s]+\/[^/\s]+$/),
    }),
  }),
  planRuntimeApproval.extend({ checkpoint, ...failedTask, interruptedContribution: contribution }),
]);
const pendingApproval = planRuntimeApproval.extend({
  reviewTree: planRuntimeApproval.shape.revision.optional(),
  proposal: planRuntimeApproval.shape.execution,
  checkpoint,
});
export const architectRuntimeApproval = z.union([landedApproval, pendingApproval]);
type TaskApproval = z.output<typeof taskRuntimeApproval>;
type Approval =
  TaskApproval | z.output<typeof planRuntimeApproval> | z.output<typeof architectRuntimeApproval>;
type RuntimeAdoption = Approval & { remote: string; recordedAt: Date };
const adoptions = 'arcnexus_coordination.runtime_adoptions';

/** Change a stopped Plan's pin after an explicit operator approval, without reopening it. */
export async function adoptPlanRuntime(
  database: Client,
  remote: string,
  staging: string,
  decision: unknown,
) {
  const approved = planRuntimeApproval.parse(decision);
  if (approved.revision !== staging)
    throw new Error('Staging changed since this Plan was captured');
  return adopt(database, remote, approved);
}

/** Replace a stopped task runtime while preserving questions and confirmed work. */
export async function adoptTaskRuntime(
  database: Client,
  remote: string,
  staging: string,
  decision: unknown,
) {
  const approved = taskRuntimeApproval.parse(decision);
  if (approved.revision !== staging) throw Error('Staging changed since this task was captured');
  return adopt(database, remote, approved);
}

/** Keep the verified landing or the prepublication staging baseline pinned. */
export async function adoptArchitectRuntime(
  database: Client,
  remote: string,
  staging: string,
  decision: unknown,
) {
  const approved = architectRuntimeApproval.parse(decision);
  if (staging !== ('landing' in approved ? approved.landing.commit : approved.revision))
    throw Error('Unexpected staging revision for Architect recovery');
  return adopt(database, remote, approved);
}

async function adopt(database: Client, remote: string, approved: Approval) {
  if (approved.previous.image === approved.replacement.image)
    throw new Error('Approve a different Host image');
  await database.query('BEGIN');
  try {
    await database.query(lockHostedProject, [remote]);
    const adoption =
      (await retainedAdoption(database, remote, approved)) ??
      (await changePin(database, remote, approved));
    await database.query('COMMIT');
    return adoption;
  } catch (error) {
    await database.query('ROLLBACK');
    throw error;
  }
}

/** A repeated setup command can acknowledge the same adoption after a lost response. */
async function retainedAdoption(database: Client, remote: string, approved: Approval) {
  const { rows } = await database.query<{ recordedAt: Date }>(
    `SELECT recorded_at AS "recordedAt" FROM ${adoptions}
      WHERE receipt=$1 AND prior_version=$2 AND approval=$3::jsonb`,
    [approved.receipt, approved.version, approvalRecord(remote, approved)],
  );
  if (rows[0]) return { ...approved, remote, ...rows[0] };
}

function stoppedCommand(approved: Approval) {
  if ('failedTask' in approved) return 'task_run';
  return 'landing' in approved || 'proposal' in approved ? 'architecture_update' : 'task_plan';
}

async function stoppedCheckpoint(database: Client, remote: string, approved: Approval) {
  const { rows } = await database.query<WorkflowReceipt>(
    `SELECT ${workflowReceiptColumns} FROM ${workflowRequestStore}
     WHERE project=$1 AND principal=$2 AND id=$3 AND worker IS NULL
       AND version=$4::bigint AND execution=$5 AND revision=$6 AND runtime=$7::jsonb
       AND state='finished' AND gate IS NULL AND NOT documentation_only
       AND ($8::text <> 'task_run' OR outcome->>'kind'='failed')
       AND (${matchingStop}) AND request->>'command'=$8 AND NOT (${retainedStagingEffect})
     FOR UPDATE`,
    [
      remote,
      approved.operator,
      approved.receipt,
      approved.version,
      approved.execution,
      approved.revision,
      JSON.stringify(approved.previous),
      stoppedCommand(approved),
      'failedTask' in approved ? approved.expiration : null,
    ],
  );
  const receipt = rows[0];
  if (!receipt) return;
  return readRetryCheckpoint(
    database,
    { remote, principal: approved.operator },
    receipt,
    'reviewTree' in approved && !!approved.reviewTree,
  );
}

function resumedHold(approved: Approval) {
  return (
    'cancelledTask' in approved ||
    'blockedSupplier' in approved ||
    'blockedRevision' in approved ||
    'blockedVerification' in approved
  );
}

async function changePin(database: Client, remote: string, approved: Approval) {
  if ('checkpoint' in approved && !('proposal' in approved) && !('failedTask' in approved)) {
    await requireHeldTask(database, remote, approved);
    return saveAdoption(database, remote, approved);
  }
  const checkpoint = await stoppedCheckpoint(database, remote, approved);
  if ('failedTask' in approved) {
    if (checkpoint?.kind !== 'activity')
      throw Error('Expected a retryable failed task before publication');
    await requireConfirmedWork(database, remote, approved);
  } else if ('proposal' in approved) {
    await prepareDelivery(database, remote, approved, checkpoint);
  } else if ('landing' in approved) {
    if (checkpoint?.kind !== 'staging')
      throw Error('The exact stopped Architect receipt is unavailable for runtime adoption');
    await requireVerifiedLanding(database, remote, approved);
  } else {
    if (checkpoint?.kind !== 'activity')
      throw new Error('The exact stopped Plan receipt is unavailable for runtime adoption');
    await requireUnpublishedPlan(database, remote, approved);
  }
  return saveAdoption(database, remote, approved);
}

/** Keep runtime recovery before the first issue or accepted publishing assignment. */
async function requireUnpublishedPlan(database: Client, remote: string, approved: Approval) {
  const { rows } = await database.query<{ safe: boolean }>(
    `WITH attempts AS (
       SELECT id, active, task_id, parent_id FROM arcnexus_coordination.runs
       WHERE project=$1 AND request_id=$2
     ), evidence AS (
       SELECT events.content::jsonb AS fact FROM arcnexus_coordination.events AS events
       JOIN attempts ON attempts.id=events.run WHERE events.project=$1
     )
     SELECT EXISTS (
       SELECT 1 FROM attempts WHERE task_id=$3 AND parent_id IS NULL
     ) AND NOT EXISTS (
       SELECT 1 FROM attempts WHERE active<>0 OR parent_id IS NOT NULL
     ) AND EXISTS (
       SELECT 1 FROM evidence WHERE jsonb_typeof(fact->'plannerEdits'->'edits')='array'
         AND fact->'plannerEdits'->'edits'<>'[]'::jsonb
     ) AND NOT EXISTS (
       SELECT 1 FROM evidence WHERE fact ?| ARRAY[
         'plan','issueIntent','issue','workspace','branch','checkpoint','gitPublication','publicationAction'
       ]
     ) AS safe`,
    [remote, approved.receipt, approved.execution],
  );
  if (!rows[0]?.safe)
    throw new Error('Runtime adoption requires retained Plan edits before any publication attempt');
}

async function saveAdoption(
  database: Client,
  remote: string,
  approved: Approval,
): Promise<RuntimeAdoption> {
  const { rows } = await database.query<{ recordedAt: Date }>(
    `INSERT INTO ${adoptions}(receipt,prior_version,approval)
     VALUES ($1,$2,$3) RETURNING recorded_at AS "recordedAt"`,
    [approved.receipt, approved.version, approvalRecord(remote, approved)],
  );
  const resume = resumedHold(approved)
    ? ",state='queued',outcome=NULL,scoped_claim=NULL,cancellation=false"
    : '';
  await database.query(
    `UPDATE ${workflowRequestStore} SET runtime=$2::jsonb${resume} WHERE id=$1`,
    [approved.receipt, JSON.stringify(approved.replacement)],
  );
  return { ...approved, remote, recordedAt: rows[0]!.recordedAt };
}

function approvalRecord(remote: string, approved: Approval) {
  return JSON.stringify({ ...approved, remote });
}

/** Require the same delivery child to have confirmed and verified this Git effect. */
async function requireVerifiedLanding(
  database: Client,
  remote: string,
  approved: z.output<typeof landedApproval>,
) {
  const { rows } = await database.query(
    `WITH attempts AS (
   SELECT id,active,task_id,parent_id FROM arcnexus_coordination.runs WHERE project=$1 AND request_id=$2
 ), facts AS (
   SELECT child.task_id, e.id, e.content::jsonb AS fact FROM attempts child
   JOIN attempts parent ON parent.id=child.parent_id AND parent.task_id=$3 AND parent.parent_id IS NULL
   JOIN arcnexus_coordination.events e ON e.project=$1 AND e.run=child.id
 )
 SELECT 1 FROM facts verified WHERE verified.fact->'protectedStagingVerified' @> $4::jsonb
 AND EXISTS (SELECT 1 FROM facts confirmed WHERE confirmed.task_id=verified.task_id
   AND confirmed.id<verified.id AND confirmed.fact->>'gitLandingConfirmed'=$5)
 AND NOT EXISTS (SELECT 1 FROM attempts WHERE active<>0)
 AND NOT EXISTS (SELECT 1 FROM facts later WHERE later.id>verified.id
   AND later.fact ?| ARRAY['gitPublication','gitLandingConfirmed','protectedStagingVerified','publicationAction'])`,
    [
      remote,
      approved.receipt,
      approved.execution,
      JSON.stringify({ ...approved.landing, parent: approved.revision }),
      approved.landing.commit,
    ],
  );
  if (!rows.length) throw Error('An exact verified Architect landing is required');
}

/** Fence the receipt before checking its inactive writer and last acknowledged work publication. */
async function requireHeldTask(database: Client, remote: string, approved: TaskApproval) {
  const locked = await database.query(
    `SELECT id FROM ${workflowRequestStore}
 WHERE project=$1 AND principal=$2 AND id=$3 AND version=$4::bigint
 AND execution=$5 AND revision=$6 AND runtime=$7::jsonb
 AND worker IS NULL AND (
   (state='waiting' AND gate->>'id'=$8 AND NOT (gate ? 'review')) OR
   (state='finished' AND gate IS NULL AND outcome->>'reason'=$9 AND continuation IS NULL
    AND NOT EXISTS (SELECT FROM ${workflowRequestStore} other WHERE other.project=$1
      AND other.id<>$3 AND (other.state<>'finished' OR (other.execution=$5 AND other.ordinal>${workflowRequestStore}.ordinal)))))
 AND request->>'command'='task_run' AND NOT documentation_only AND reply IS NULL
 AND (($10::text IS NULL AND NOT cancellation AND outcome->>'kind'='blocked')
 OR (cancellation AND outcome->>'kind'='cancelled' AND outcome->>'operatorReason'=$10))
 AND continuation->'stagingRecovery' IS NULL AND NOT (${retainedStagingEffect}) FOR UPDATE`,
    [
      remote,
      approved.operator,
      approved.receipt,
      approved.version,
      approved.execution,
      approved.revision,
      JSON.stringify(approved.previous),
      'gate' in approved ? approved.gate : null,
      heldReason(approved),
      'cancelledTask' in approved ? approved.cancelledTask.reason : null,
    ],
  );
  if (!locked.rowCount) throw Error('The exact stopped task is unavailable for runtime adoption');
  await requireConfirmedWork(database, remote, approved);
}

// A model hold, unanswered question or rejected review cannot substitute for a blocked supplier.
const supplierStop = `EXISTS (
 SELECT FROM facts link JOIN facts blocked ON blocked.id>link.id
 JOIN facts terminal ON terminal.run=blocked.run AND terminal.id>blocked.id
 WHERE blocked.id>acknowledged AND blocked.run=(SELECT max(id) FROM attempts)
 AND NOT EXISTS (SELECT FROM facts turn WHERE turn.run=blocked.run AND turn.id<blocked.id
   AND turn.fact ?| ARRAY['nativeStarted','activation','verdict','architectureWrite'])
 AND blocked.id=(SELECT max(id) FROM facts WHERE fact ? 'activation')
 AND terminal.id=(SELECT max(id) FROM facts WHERE fact ? 'outcome')
 AND terminal.fact#>>'{outcome,kind}'='blocked' AND terminal.fact#>>'{outcome,reason}'=$9::jsonb->>'reason'
 AND blocked.fact->'activation' @> ($9::jsonb-'reason')
 AND blocked.fact#>>'{activation,outcome,kind}'='blocked'
 AND blocked.fact#>>'{activation,outcome,reason}'=$9::jsonb->>'reason'
 AND link.id=(SELECT max(id) FROM facts WHERE fact ? 'plan')
 AND link.fact#>>'{supplier,milestone}'=$9::jsonb->>'milestone'
 AND link.fact#>>'{supplier,request,kind}'='supplier'
 AND link.fact#>>'{supplier,request,owner}'=$9::jsonb->>'owner'
 AND EXISTS (SELECT FROM jsonb_array_elements(link.fact#>'{plan,milestones}') m
   WHERE m->>'id'=$9::jsonb->>'milestone' AND m->>'owner'=$9::jsonb->>'owner'
   AND m->>'checkpointFrom'=link.fact#>>'{supplier,request,requester}'))
`;

// A rejected Director revision must still refer to the exact pending supplier activation.
const revisionStop = `EXISTS (
 SELECT FROM facts request JOIN facts repair ON repair.run=request.run AND repair.id>request.id
 JOIN facts terminal ON terminal.run=request.run AND terminal.id>repair.id
 WHERE request.run=(SELECT max(id) FROM attempts) AND request.id>acknowledged
 AND request.id=(SELECT max(id) FROM facts WHERE fact ? 'activation')
 AND request.fact#>>'{activation,outcome,kind}'='supplier'
 AND request.fact#>>'{activation,milestone}'=$10::jsonb->>'requester'
 AND request.fact#>'{activation,outcome}' @> ($10::jsonb-'diagnostic'-'requester')
 AND repair.id=(SELECT max(id) FROM facts WHERE fact ? 'feedback')
 AND repair.fact#>>'{feedback,kind}'='plan-repair'
 AND repair.fact#>>'{feedback,diagnostic}'=$10::jsonb->>'diagnostic'
 AND repair.fact#>'{feedback,original}'=(request.fact#>'{activation,outcome}') ||
     jsonb_build_object('requester', $10::jsonb->>'requester')
 AND terminal.id=(SELECT max(id) FROM facts WHERE fact ? 'outcome')
 AND terminal.fact#>>'{outcome,kind}'='blocked'
 AND terminal.fact#>>'{outcome,reason}'='${repeatedFinding}' || ($10::jsonb->>'diagnostic')
 AND NOT EXISTS (SELECT FROM facts WHERE id>request.id AND fact ?| ARRAY[
 'plan','position','verdict','escalationQuestion','architectureDecision','architectureWrite','architecturePending'])
)`;

// Only restore a stopped replay of an already adopted catalog, before any model work.
const verificationStop = `EXISTS (
 SELECT FROM facts adopted JOIN facts pending ON pending.id>adopted.id
 JOIN facts terminal ON terminal.run=pending.run AND terminal.id>pending.id
 WHERE pending.run=(SELECT max(id) FROM attempts) AND pending.id>acknowledged
 AND adopted.id=(SELECT max(id) FROM facts WHERE fact ? 'architectureAdoption')
 AND adopted.fact->'architectureAdoption' @> ($11::jsonb-'diagnostic')
 AND adopted.fact#>>'{architectureAdoption,receipt}' IS NOT NULL
 AND pending.id=(SELECT max(id) FROM facts WHERE fact ? 'architecturePending')
 AND pending.fact->'architecturePending'=($11::jsonb-'revision') || jsonb_build_object('head',$4::text)
 AND terminal.id=(SELECT max(id) FROM facts WHERE fact ? 'outcome')
 AND terminal.fact#>>'{outcome,kind}'='blocked'
 AND terminal.fact#>>'{outcome,reason}'=$11::jsonb->>'diagnostic'
 AND NOT EXISTS (SELECT FROM facts WHERE run=pending.run AND fact ?| ARRAY[
 'nativeStarted','activation','plan','position','verdict','escalationQuestion','architectureDecision','architectureWrite'])
)`;

const confirmedWork = `WITH attempts AS (SELECT id,active,parent_id,task_id FROM arcnexus_coordination.runs
 WHERE project=$1 AND request_id=$2), facts AS (
 SELECT e.id,e.run,e.content::jsonb AS fact FROM arcnexus_coordination.events e
 JOIN attempts a ON a.id=e.run WHERE e.project=$1
 ), latest AS (
 SELECT max(id) FILTER(WHERE fact ? 'checkpoint') AS saved,
 max(id) FILTER(WHERE fact ? 'gitWorkCheckpoint') AS sent,
 max(id) FILTER(WHERE fact ? 'confirmed') AS acknowledged FROM facts
 )
 SELECT 1 FROM latest
 JOIN facts a ON a.id=saved JOIN facts b ON b.id=sent JOIN facts c ON c.id=acknowledged
 WHERE ($9::jsonb IS NULL OR ${supplierStop}) AND ($10::jsonb IS NULL OR ${revisionStop})
 AND ($11::jsonb IS NULL OR ${verificationStop})
 AND ($12::bigint IS NULL OR EXISTS (
   SELECT FROM facts terminal WHERE terminal.run=$12 AND terminal.run=(SELECT max(id) FROM attempts)
    AND terminal.id=(SELECT max(id) FROM facts) AND terminal.id>acknowledged
    AND terminal.fact#>>'{outcome,kind}'='cancelled'
    AND terminal.fact#>>'{outcome,reason}'='Cancelled by operator'))
 AND saved<sent AND sent<acknowledged AND a.fact->'checkpoint'->>'head'=$4
 AND b.fact->'gitWorkCheckpoint'->>'remote'=$1
 AND b.fact->'gitWorkCheckpoint'->>'branch'=$5
 AND b.fact->'gitWorkCheckpoint'->>'head'=$4 AND c.fact->>'confirmed'=$4
 AND NOT EXISTS(SELECT 1 FROM attempts WHERE active<>0 OR
   CASE WHEN parent_id IS NULL THEN task_id IS DISTINCT FROM $3
        WHEN $8::text IS NULL THEN parent_id IS DISTINCT FROM $6::bigint
        ELSE task_id IS DISTINCT FROM (SELECT task_id FROM attempts WHERE id=c.run)
          OR parent_id NOT IN (SELECT id FROM attempts WHERE parent_id IS NULL) END)

 AND ($6::bigint IS NULL OR EXISTS(
    SELECT FROM facts adopted JOIN attempts child ON child.id=adopted.run
    WHERE (child.parent_id=$6 OR ($8 IS NOT NULL AND child.parent_id<$6)) AND a.run=b.run AND b.run=c.run AND adopted.run=c.run AND adopted.id>acknowledged
    AND adopted.fact->'architectureAdoption' @> $7::jsonb))
 AND ($8 IS NULL OR EXISTS (
   SELECT FROM attempts child JOIN facts candidate ON candidate.run=child.id
   JOIN facts terminal ON terminal.run=child.id AND terminal.id>candidate.id
   WHERE child.parent_id=$6 AND child.id=(SELECT max(id) FROM attempts)
   AND candidate.id=(SELECT max(id) FROM facts WHERE fact ? 'candidate')
   AND candidate.fact#>>'{verdict,kind}'='rejected' AND candidate.fact#>>'{verdict,candidate}'=$8
   AND candidate.id>acknowledged AND candidate.fact#>>'{candidate,digest}'=$8
   AND terminal.id=(SELECT max(id) FROM facts WHERE run=child.id AND fact ? 'outcome')
   AND terminal.fact#>>'{outcome,kind}'='blocked' AND terminal.fact#>>'{outcome,reason}'='${rejectedGuide}'))
 AND NOT EXISTS(SELECT 1 FROM facts WHERE fact ?| ARRAY['gitPublication','publicationAction','gitLandingConfirmed','protectedStagingVerified']
)
 AND CASE WHEN $13::jsonb IS NULL THEN NOT EXISTS (SELECT FROM facts WHERE id>saved AND fact ?| ARRAY['editIntent','edits','issueIntent'])
 WHEN $13::jsonb ? 'interrupted' THEN ${checkpoints.interruptedContribution} ELSE ${checkpoints.confirmedContribution} END`;

/** Only a fully acknowledged checkpoint with no later uncertain edits can resume. */
async function requireConfirmedWork(
  database: Client,
  remote: string,
  approved: TaskApproval | z.output<typeof pendingApproval>,
  parent?: number,
) {
  const result = await database.query(confirmedWork, [
    remote,
    approved.receipt,
    approved.execution,
    approved.checkpoint.head,
    approved.checkpoint.branch,
    parent ?? null,
    'proposal' in approved
      ? JSON.stringify({
          id: approved.proposal,
          before: approved.revision,
          revision: approved.checkpoint.head,
        })
      : null,
    'reviewTree' in approved ? approved.reviewTree : null,
    'blockedSupplier' in approved ? JSON.stringify(approved.blockedSupplier) : null,
    'blockedRevision' in approved ? JSON.stringify(approved.blockedRevision) : null,
    'blockedVerification' in approved ? JSON.stringify(approved.blockedVerification) : null,
    'cancelledTask' in approved ? approved.cancelledTask.run : null,
    checkpoints.contributionProof(approved),
  ]);
  if (!result.rowCount)
    throw Error('Task requires an inactive, confirmed work checkpoint before publication');
}

async function prepareDelivery(
  database: Client,
  remote: string,
  approved: z.output<typeof pendingApproval>,
  checkpoint: Awaited<ReturnType<typeof stoppedCheckpoint>>,
) {
  if (
    checkpoint?.kind !== 'architecture' ||
    checkpoint.continuation.proposal !== approved.proposal ||
    checkpoint.continuation.baseline !== approved.revision
  )
    throw Error('Missing approved Architect delivery checkpoint');
  await requireConfirmedWork(database, remote, approved, checkpoint.continuation.afterRun);
  if (
    approved.reviewTree &&
    !(await queueRetry(
      database,
      { remote, principal: approved.operator },
      checkpoint,
      approved.reviewTree,
    ))
  )
    throw Error('Rejected Architect checkpoint changed before re-review');
}

function heldReason(approved: TaskApproval) {
  if ('cancelledTask' in approved) return 'Cancelled by operator';
  if ('blockedVerification' in approved) return approved.blockedVerification.diagnostic;
  if ('blockedSupplier' in approved) return approved.blockedSupplier.reason;
  return 'blockedRevision' in approved
    ? repeatedFinding + approved.blockedRevision.diagnostic
    : null;
}
