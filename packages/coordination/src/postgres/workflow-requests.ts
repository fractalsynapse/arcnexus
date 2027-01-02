import { RequiredCheckContributions } from './required-checks.js';
import { finishRetainedRound } from './retained-round.js';
import { reconcileHosted } from './reconcile.js';
import { workflowReceiptChannel } from './workflow-receipts-schema.js';
import { subscribeWorkflowRequests } from './workflow-notices.js';
import type { RuntimeImage } from '../../../foundation/src/runtime-image.js';
import type { Client } from 'pg';
import {
  assignedRevision,
  assignedRuntime,
  recoveryBinding,
  workflowReceiptColumns as columns,
} from './workflow-receipt-query.js';
import { queueRetry, readRetryCheckpoint, type RetryCheckpoint } from './workflow-retry.js';
import { readRunLanes, workflowRequestStore as store } from './workflow-run-lanes.js';
import {
  acceptsIndependentTask,
  workflowShouldYield,
  yieldWorkflowAtBoundary,
} from './workflow-yield.js';
import type { ClaimedReceipt, WorkflowGate, WorkflowReceipt } from './workflow-receipt-types.js';

export type { WorkflowGate, WorkflowReceipt } from './workflow-receipt-types.js';

const admission = `WITH entered AS (
      INSERT INTO ${store} (project,principal,id,request,revision,state,documentation_directories,dependencies)
      SELECT $1,$2,$3,$4::jsonb,$5,'queued',$6::jsonb,$7::uuid[]
      WHERE EXISTS (SELECT 1 FROM arcnexus_coordination.hosted_projects WHERE project=$1)
        AND NOT EXISTS (
          SELECT 1 FROM unnest($7::uuid[]) AS required(id)
          WHERE required.id=$3 OR NOT EXISTS (
            SELECT 1 FROM ${store} dependency
            WHERE dependency.id=required.id AND dependency.project=$1 AND dependency.principal=$2
          )
        )
      ON CONFLICT DO NOTHING RETURNING ${columns}
      ), refused AS (
        INSERT INTO arcnexus_coordination.admission_refusals(receipt,observation)
        SELECT w.id,jsonb_build_object(
          'request',$3::uuid,'command',$4::jsonb->>'command','revision',$5::text,
          'digest',encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),
          'at',statement_timestamp(),'created',false,'execution',w.execution,
          'state',w.state,'version',w.version::text)
        FROM ${store} w
        WHERE w.project=$1 AND w.principal=$2 AND w.state<>'finished'
          AND NOT EXISTS (SELECT FROM entered)
          AND NOT EXISTS (SELECT FROM ${store} existing WHERE existing.id=$3)
      ) SELECT * FROM entered`;
// A pending contribution keeps the original writer fence and needs no operator reply.
const visibleColumns = `${columns}, CASE WHEN state='running' THEN (
  SELECT CASE WHEN NOT (event ?| ARRAY['result','release']) THEN jsonb_build_object(
    'owner', event#>>'{assignment,owner}', 'activity',event#>>'{assignment,activity}',
    'command',event#>>'{assignment,check,command}', 'provider',event#>>'{assignment,provider}'
  ) END FROM arcnexus_coordination.runs r JOIN arcnexus_coordination.events e
    ON e.project=r.project AND e.run=r.id
  CROSS JOIN LATERAL (SELECT e.content::jsonb->'requiredCheck' AS event) scoped
  WHERE r.project=workflow_requests.project AND r.request_id=workflow_requests.id
    AND event#>>'{assignment,receipt}'=workflow_requests.id::text
  ORDER BY e.id DESC FETCH FIRST ROW ONLY
) END AS "pendingCheck"`;

const retainedReason = `CASE WHEN outcome ? 'operatorReason' THEN jsonb_build_object('operatorReason',outcome->>'operatorReason') ELSE '{}'::jsonb END`;
const cancelledOutcome = { kind: 'cancelled', reason: 'Cancelled by operator', evidence: [] };

type Caller = { remote: string; principal: string };
type Worker = {
  remote: string;
  worker: string;
  runtime?: RuntimeImage;
  request?: string;
};
type RetriedReceipt = Omit<WorkflowReceipt, 'runtime'> &
  Pick<ClaimedReceipt, 'continuation'> & { assignedRuntime: RuntimeImage | null };

/** Persist one authorized command position and its operator answer per project. */
export class WorkflowRequests extends RequiredCheckContributions {
  /** Use the same Coordination database as the project writer. */
  constructor(
    private readonly database: Client,
    private readonly notifications = database,
  ) {
    super(database);
  }

  /** Subscribe to changes for one trusted project assignment. */
  watch(remote: string | readonly string[], signal: AbortSignal) {
    return subscribeWorkflowRequests(this.notifications, remote, signal);
  }

  /** Follow committed receipt changes independently of launcher wakeups. */
  watchReceipts(remote: string, signal: AbortSignal, receipt?: string) {
    const identity = receipt ? remote + '/' + receipt : remote;
    return subscribeWorkflowRequests(this.notifications, identity, signal, workflowReceiptChannel);
  }

  /** A receipt without an outstanding check must retain its original wire shape. */
  private async visibleReceipts(filter: string, values: unknown[]) {
    const result = await this.database.query<WorkflowReceipt>(
      `SELECT ${visibleColumns} FROM ${store} ${filter}`,
      values,
    );
    for (const receipt of result.rows)
      if (receipt.pendingCheck === null) delete receipt.pendingCheck;
    return result;
  }

  /** Recover the operator's active command or their most recently submitted result. */
  async current(caller: Caller) {
    const { rows } = await this.visibleReceipts(
      `WHERE project=$1 AND principal=$2 AND NOT documentation_only
       ORDER BY (state <> 'finished') DESC, ordinal DESC FETCH FIRST ROW ONLY`,
      [caller.remote, caller.principal],
    );
    return rows[0];
  }

  /** Admit one request and return exact duplicate submissions idempotently. */
  async submit(
    caller: Caller,
    id: string,
    request: unknown,
    revision: string,
    documentationDirectories?: string[],
    dependencies: string[] = [],
  ) {
    const content = JSON.stringify(request);
    const values = [caller.remote, caller.principal, id, content, revision];
    const entered = await this.database.query<WorkflowReceipt>(admission, [
      ...values,
      JSON.stringify(documentationDirectories ?? null),
      [...new Set(dependencies)].sort(),
    ]);
    if (entered.rows[0]) return entered.rows[0];
    const existing = await this.replay(caller, id, request, dependencies);
    if (!existing) throw new Error('Workflow request is unavailable or the project is busy');
    return existing;
  }

  /** Replay exact admission by ID, or by an authorized contributor selection. */
  async replay(
    caller: Caller,
    id: string | undefined,
    request: unknown,
    dependencies: string[] = [],
  ) {
    const { rows } = await this.visibleReceipts(
      `WHERE project=$1 AND principal=$2 AND ($3::uuid IS NULL OR id=$3) AND request=$4::jsonb AND dependencies=$5::uuid[] AND NOT documentation_only ORDER BY ordinal DESC FETCH FIRST ROW ONLY`,
      [
        caller.remote,
        caller.principal,
        id ?? null,
        JSON.stringify(request),
        [...new Set(dependencies)].sort(),
      ],
    );
    return rows[0];
  }

  /** List only the caller's retained command receipts in submission order. */
  async list(caller: Caller) {
    const { rows } = await this.visibleReceipts(
      `WHERE project=$1 AND principal=$2 AND NOT documentation_only
       ORDER BY ordinal DESC`,
      [caller.remote, caller.principal],
    );
    return rows;
  }

  /** Return only the instruction, live state and retained execution for each caller-owned Run. */
  async runLanes(caller: Caller) {
    return readRunLanes(this.database, caller.remote, caller.principal);
  }

  /** Check whether an independent goal may be submitted alongside the current command. */
  async acceptsIndependentTask(caller: Caller) {
    return acceptsIndependentTask(this.database, caller.remote);
  }

  /** Find the durable position that the bound Host can restore. */
  retryCheckpoint(caller: Caller, receipt: WorkflowReceipt) {
    return readRetryCheckpoint(this.database, caller, receipt);
  }

  /** Compare and reopen the exact finished receipt without replacing its execution. */
  queueRetry(caller: Caller, checkpoint: RetryCheckpoint) {
    return queueRetry(this.database, caller, checkpoint);
  }

  /** Keep staging-only internal consumers on the same fenced retry operation. */
  async retryIntegration(caller: Caller, id: string) {
    const receipt = await this.read(caller, id);
    const retry =
      receipt.reconcilable && (await this.queueRetry(caller, { kind: 'staging', receipt }));
    if (!retry) throw new Error('This workflow has no staging effect to reconcile');
    return retry;
  }

  /** Read a receipt in the original initiating operator's scope. */
  async read(caller: Caller, id: string) {
    const { rows } = await this.visibleReceipts(`WHERE project=$1 AND principal=$2 AND id=$3`, [
      caller.remote,
      caller.principal,
      id,
    ]);
    if (!rows[0]) throw new Error('Workflow request unavailable');
    return rows[0];
  }

  /** Resolve a logical execution to its most recent authorized receipt. */
  async readExecution(caller: Caller, execution: string) {
    const { rows } = await this.visibleReceipts(
      `
       WHERE project=$1 AND principal=$2 AND NOT documentation_only AND (
         execution=$3 OR id IN (
           SELECT child.request_id FROM arcnexus_coordination.runs child
           WHERE child.project=$1 AND child.task_id=$3 AND child.parent_id IS NOT NULL
         )
       )
       ORDER BY ordinal DESC LIMIT 1`,
      [caller.remote, caller.principal, execution],
    );
    if (!rows[0]) throw new Error('Workflow execution unavailable');
    return rows[0];
  }

  /** Record a response only for the exact open approval and then make the request runnable. */
  async answer(caller: Caller, id: string, gate: string, answer: string) {
    const values = [caller.remote, caller.principal, id, gate, answer];
    const { rows } = await this.database.query<WorkflowReceipt>(
      `UPDATE ${store} SET state='queued', reply=$5,
          answers=CASE WHEN gate->'review'->>'kind'='architecture'
            THEN answers || jsonb_build_object($4::text,$5::text) ELSE answers END
       WHERE project=$1 AND principal=$2 AND id=$3 AND state='waiting' AND reply IS NULL
         AND NOT documentation_only AND gate->>'id'=$4
         AND (gate->'review'->>'kind' IS DISTINCT FROM 'architecture' OR NOT (answers ? $4)
              OR (answers->>$4=$5 AND reply IS NULL AND worker IS NULL AND NOT cancellation))
       RETURNING ${columns}`,
      values,
    );
    if (rows[0]) return rows[0];
    const acknowledged = await this.visibleReceipts(
      `
       WHERE project=$1 AND principal=$2 AND id=$3 AND NOT documentation_only
         AND answers->>$4=$5`,
      values,
    );
    if (!acknowledged.rows[0]) throw new Error('Workflow approval is no longer open');
    return acknowledged.rows[0];
  }

  /** Discover distinct launchable receipts without exposing request contents to launchers. */
  async loadAssignments(remote: string) {
    const { rows } = await this.database.query<{
      id: string;
      revision: string;
      parallel: boolean;
      priority: WorkflowReceipt['priority'];
      ordinal: string;
      yieldable: boolean;
      state: 'queued' | 'running';
      recovery: boolean;
    }>(
      `SELECT id,${assignedRevision} AS revision,state,logical_task IS NOT NULL AS parallel,ordinal::text,
        CASE WHEN arcnexus_coordination.focused_work(id,request) THEN 'focused' ELSE 'background' END AS priority,
        request->>'command'='refine' AS yieldable,
         ${recoveryBinding} IS NOT NULL AS recovery FROM ${store}
       WHERE project=$1 AND NOT documentation_only AND state IN ('queued','running')
         AND (state='running' OR arcnexus_coordination.dependencies_ready(dependencies))
       ORDER BY (state='running') DESC, arcnexus_coordination.focused_work(id,request) DESC, ${store}.ordinal`,
      [remote],
    );
    return rows.map(({ recovery, ...assignment }) =>
      recovery ? { ...assignment, stagingRecovery: true as const } : assignment,
    );
  }

  /** Select the protected path for an exact eligible guide receipt before constructing a Host. */
  async protectsExclusivePublication(owner: Worker & { revision: string }) {
    if (!owner.request) return false;
    const { rowCount } = await this.database.query(
      `SELECT id FROM ${store}
       WHERE project=$1 AND worker IS NOT DISTINCT FROM
         CASE WHEN state='running' THEN $2::text ELSE worker END
         AND revision=$3 AND id=$4 AND state IN ('queued','running')
         AND NOT documentation_only AND arcnexus_coordination.exclusive_publication(request,continuation)
         AND (execution IS NULL OR EXISTS (SELECT 1 FROM arcnexus_coordination.runs AS history
           WHERE history.project=workflow_requests.project
             AND history.task_id=workflow_requests.execution AND history.parent_id IS NULL
             AND (history.request_id=workflow_requests.id
               OR (workflow_requests.continuation IS NOT NULL
                 AND history.id = (workflow_requests.continuation->>'afterRun')::bigint
                 AND (history.request_id::text=workflow_requests.continuation->>'source'
                   OR history.request_id IS NULL)))))`,
      [owner.remote, owner.worker, owner.revision, owner.request],
    );
    return Boolean(rowCount);
  }

  /** Transfer the pending request to a Host with the verified revision and retained image. */
  async claim(owner: Worker & { revision: string }) {
    const runtime = owner.runtime ? JSON.stringify(owner.runtime) : null;
    const { rows } = await this.database.query<ClaimedReceipt>(
      `UPDATE ${store} SET state='running',worker=$2,scoped_claim=$5,runtime=COALESCE(runtime,$4::jsonb)
       WHERE id=(
         SELECT id FROM ${store}
         WHERE project=$1 AND ${assignedRevision}=$3 AND state='queued' AND NOT cancellation
           AND NOT documentation_only AND (${assignedRuntime} IS NULL OR ${assignedRuntime}=$4::jsonb)
           AND arcnexus_coordination.dependencies_ready(dependencies)
           AND (id=$5::uuid OR ($5 IS NULL AND logical_task IS NULL))
         ORDER BY arcnexus_coordination.focused_work(id,request) DESC, ordinal LIMIT 1 FOR UPDATE SKIP LOCKED
       ) AND NOT EXISTS (
         SELECT 1 FROM ${store} WHERE project=$1 AND worker=$2 AND state='running'
       )
       RETURNING ${columns},principal,reply,documentation_directories AS "documentationDirectories",
         floor(extract(epoch from submitted_at)*1000)::double precision AS "submittedAt",
         NULLIF(continuation - 'stagingRecovery','{}'::jsonb) AS continuation,${recoveryBinding} AS "stagingRecovery"`,
      [owner.remote, owner.worker, owner.revision, runtime, owner.request ?? null],
    );
    if (!rows[0]) await this.verifyQueuedImage(owner, runtime);
    return rows[0];
  }

  /** Name the retained prerequisite when the queued command needs a different image. */
  private async verifyQueuedImage(owner: Worker & { revision: string }, runtime: string | null) {
    const { rows } = await this.database.query<{ runtime: RuntimeImage }>(
      `SELECT ${assignedRuntime} AS runtime FROM ${store} WHERE project=$1 AND ${assignedRevision}=$2 AND state='queued'
         AND NOT documentation_only AND ${assignedRuntime} IS NOT NULL AND ${assignedRuntime} IS DISTINCT FROM $3::jsonb
         AND (id=$4::uuid OR ($4 IS NULL AND logical_task IS NULL))`,
      [owner.remote, owner.revision, runtime, owner.request ?? null],
    );
    if (rows[0]) throw imageUnavailable(rows[0].runtime);
  }

  /** Check the trusted provider's nominated receipt against current durable eligibility. */
  async shouldYield(owner: Worker, id: string, focused: string) {
    return workflowShouldYield(this.database, owner, id, focused);
  }

  /** Release a finished attempt only after its root has durably acknowledged yield. */
  async yieldAtBoundary(owner: Worker, id: string) {
    return yieldWorkflowAtBoundary(this.database, owner, id, cancelledOutcome);
  }

  /** Request cancellation while retaining the canonical active run's ownership. */
  async cancel(caller: Caller, id: string, operatorReason?: string) {
    const cancelled = JSON.stringify({ ...cancelledOutcome, operatorReason });
    const { rows } = await this.database.query<WorkflowReceipt>(
      `UPDATE ${store}
       SET cancellation=true,state=CASE WHEN state='running' THEN state ELSE 'finished' END,
           outcome=CASE WHEN state='running' THEN CASE WHEN $4::jsonb ? 'operatorReason' THEN COALESCE(outcome,'{}'::jsonb) || jsonb_build_object('operatorReason',$4::jsonb->>'operatorReason') ELSE outcome END ELSE $4::jsonb END,
           gate=CASE WHEN state='running' THEN gate ELSE NULL END,
           reply=CASE WHEN state='running' THEN reply ELSE NULL END
       WHERE project=$1 AND principal=$2 AND id=$3 AND state <> 'finished' RETURNING ${columns}`,
      [caller.remote, caller.principal, id, cancelled],
    );
    return rows[0] ?? this.read(caller, id);
  }

  /** Check an operator cancellation using the exact current Host lease. */
  async cancelled(owner: Worker, id: string) {
    const { rows } = await this.database.query<{ cancellation: boolean }>(
      `SELECT cancellation FROM ${store} WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'`,
      [owner.remote, owner.worker, id],
    );
    return rows[0]?.cancellation ?? true;
  }

  /** Reconcile the departed assigned worker before consuming its retained command. */
  async recover(owner: Worker, confirmStopped: (worker: string) => boolean | Promise<boolean>) {
    const { rows } = await this.database.query<RetriedReceipt>(
      `SELECT ${columns},continuation,${assignedRuntime} AS "assignedRuntime" FROM ${store}
       WHERE project=$1 AND worker=$2 AND state='running' AND NOT documentation_only
         AND (id=$3::uuid OR ($3 IS NULL AND logical_task IS NULL))`,
      [owner.remote, owner.worker, owner.request ?? null],
    );
    const request = rows[0];
    if (!request || !(await confirmStopped(owner.worker))) return false;
    const runtime = request.assignedRuntime;
    if (runtime && (runtime.image !== owner.runtime?.image || runtime.base !== owner.runtime.base))
      throw imageUnavailable(runtime);
    const retired = await recoverWriter(this.database, owner, request);
    if (!retired && (await finishRetainedRound(this.database, owner, request.id))) return true;
    const terminal = !retired && (await this.recoveredOutcome(owner, request));
    if (terminal) await this.settle(owner, request.id, terminal);
    else await this.releaseClaim(owner, request.id, { kind: 'interrupted' });
    return true;
  }

  /** Recover an already recorded terminal result after loss between journal and receipt commits. */
  private async recoveredOutcome(owner: Worker, request: RetriedReceipt) {
    if (!request.execution) return;
    const command = request.request as { command: string; goal?: string };
    if (command.command === 'task_run' && command.goal === undefined) {
      const { rows } = await this.database.query(
        `SELECT id FROM arcnexus_coordination.rounds WHERE project=$1 AND namespace='hosted:' || $2 || ':task' AND finished=0`,
        [owner.remote, request.id],
      );
      if (rows.length) return;
      throw new Error('The stopped round requires trusted reconciliation of its aggregate result');
    }
    const { rows } = await this.database.query<{ outcome: { kind: string } }>(
      `SELECT e.content::jsonb->'outcome' AS outcome
       FROM arcnexus_coordination.runs r JOIN arcnexus_coordination.events e
         ON e.project=r.project AND e.run=r.id
       WHERE r.project=$1 AND r.task_id=$2 AND r.parent_id IS NULL AND r.active=0
         AND e.content::jsonb ? 'outcome' AND r.lease::jsonb->>'worker'=$3
         AND ($4::bigint IS NULL OR r.id>$4)
       ORDER BY e.id DESC FETCH FIRST ROW ONLY`,
      [owner.remote, request.execution, owner.worker, request.continuation?.afterRun ?? null],
    );
    const outcome = rows[0]?.outcome;
    if (!outcome || ['blocked', 'cancelled', 'yielded'].includes(outcome.kind)) return;
    return outcome;
  }

  /** Resume the exact command and answer or finish a retained operator cancellation. */
  async releaseClaim(
    owner: Worker,
    id: string,
    transition: { kind: 'interrupted' } | { kind: 'deferred'; outcome: { kind: 'blocked' } },
  ) {
    const deferred = transition.kind === 'deferred' ? JSON.stringify(transition.outcome) : null;
    const result = await this.database.query(
      `UPDATE ${store}
       SET worker=NULL,state=CASE WHEN cancellation THEN 'finished' WHEN $5::jsonb IS NOT NULL THEN 'waiting' ELSE 'queued' END,
           outcome=CASE WHEN cancellation THEN $4::jsonb || ${retainedReason} ELSE COALESCE($5::jsonb,outcome) END,
           gate=CASE WHEN cancellation THEN NULL ELSE gate END,
           reply=CASE WHEN cancellation THEN NULL ELSE reply END
       WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'
       AND ($5::jsonb IS NULL OR (gate IS NOT NULL AND reply IS NOT NULL))`,
      [owner.remote, owner.worker, id, JSON.stringify(cancelledOutcome), deferred],
    );
    if (!result.rowCount) throw new Error('Workflow request ownership was lost');
  }

  /** Checkpoint the accepted round before closing the captured inventory. */
  async completeRound(
    owner: Worker,
    id: string,
    result: { kind: 'round'; completed: boolean; round: number },
  ) {
    if (!result.completed) throw new Error('Cannot checkpoint an unfinished round');
    const saved = await this.database.query(
      `UPDATE ${store} SET outcome=$4::jsonb
       WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'
         AND request->>'command'='task_run' AND NOT request ? 'goal'`,
      [owner.remote, owner.worker, id, JSON.stringify(result)],
    );
    if (!saved.rowCount) throw new Error('Workflow request ownership was lost');
  }

  /** Publish the first admitted logical execution for a running invocation. */
  async bind(owner: Worker, id: string, execution: string) {
    await this.database.query(
      `UPDATE ${store} SET execution=COALESCE(execution,$4)
       WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'`,
      [owner.remote, owner.worker, id, execution],
    );
  }

  /** Retain the exact gate for a held result or close a terminal request. */
  async settle(owner: Worker, id: string, outcome: unknown, gate?: WorkflowGate) {
    const result = await this.database.query(
      `UPDATE ${store} SET state=$4,outcome=CASE WHEN cancellation THEN $5::jsonb || ${retainedReason} ELSE $5::jsonb END,gate=$6::jsonb,worker=NULL,reply=NULL
       WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'`,
      [
        owner.remote,
        owner.worker,
        id,
        gate ? 'waiting' : 'finished',
        JSON.stringify(outcome),
        gate ? JSON.stringify(gate) : null,
      ],
    );
    if (!result.rowCount) throw new Error('Workflow request ownership was lost');
  }
}

/** Recover only the departed writer whose receipt or legacy project reservation was held. */
async function recoverWriter(database: Client, owner: Worker, request: RetriedReceipt) {
  const stopped = (worker: string) => worker === owner.worker;
  if (request.parallel || owner.request) {
    const retired = await reconcileHosted(database, owner.remote, stopped, request.id);
    if (retired || request.parallel) return retired;
  }
  return reconcileHosted(database, owner.remote, stopped);
}

function imageUnavailable(runtime: RuntimeImage) {
  return new Error('The workflow requires its pinned Host image ' + runtime.image);
}
