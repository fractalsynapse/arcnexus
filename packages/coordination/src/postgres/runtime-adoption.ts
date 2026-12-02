import type { Client } from 'pg';
import { z } from 'zod';
import { runtimeImageSchema } from '../../../foundation/src/runtime-image.js';
import { lockHostedProject } from './session-schema.js';
import { workflowReceiptColumns } from './workflow-receipt-query.js';
import type { WorkflowReceipt } from './workflow-receipt-types.js';
import { readRetryCheckpoint } from './workflow-retry.js';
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

type Approval = z.output<typeof planRuntimeApproval>;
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

async function changePin(database: Client, remote: string, approved: Approval) {
  const { rows } = await database.query<WorkflowReceipt>(
    `SELECT ${workflowReceiptColumns} FROM ${workflowRequestStore}
     WHERE project=$1 AND principal=$2 AND id=$3 AND worker IS NULL
       AND version=$4::bigint AND execution=$5 AND revision=$6 AND runtime=$7::jsonb
       AND state='finished' AND gate IS NULL AND NOT documentation_only
       AND NOT cancellation AND request->>'command'='task_plan'
     FOR UPDATE`,
    [
      remote,
      approved.operator,
      approved.receipt,
      approved.version,
      approved.execution,
      approved.revision,
      JSON.stringify(approved.previous),
    ],
  );
  const receipt = rows[0];
  const checkpoint =
    receipt &&
    (await readRetryCheckpoint(database, { remote, principal: approved.operator }, receipt));
  if (checkpoint?.kind !== 'activity')
    throw new Error('The exact stopped Plan receipt is unavailable for runtime adoption');
  await requireUnpublishedPlan(database, remote, approved);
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
  await database.query(`UPDATE ${workflowRequestStore} SET runtime=$2::jsonb WHERE id=$1`, [
    approved.receipt,
    JSON.stringify(approved.replacement),
  ]);
  return { ...approved, remote, recordedAt: rows[0]!.recordedAt };
}

function approvalRecord(remote: string, approved: Approval) {
  return JSON.stringify({ ...approved, remote });
}
