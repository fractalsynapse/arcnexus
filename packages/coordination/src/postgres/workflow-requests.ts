import { finishRetainedRound } from './retained-round.js';
import { reconcileHosted } from './reconcile.js';
import { workflowReceiptChannel } from './workflow-receipts-schema.js';
import { subscribeWorkflowRequests } from './workflow-notices.js';
import type { RuntimeImage } from '../../../foundation/src/runtime-image.js';
import type { Client } from 'pg';
import type { ArchitectureContinuation } from '../architecture-continuation.js';
import { readImportedTimeline } from './read-timeline.js';
import { readRunLanes, workflowRequestStore as store } from './workflow-run-lanes.js';
import type { ClaimedReceipt, WorkflowGate, WorkflowReceipt } from './workflow-receipt-types.js';

export type { WorkflowGate, WorkflowReceipt } from './workflow-receipt-types.js';

const awaitingStaging = `outcome->>'resume'='staging'
  OR outcome->'goals'->-1->'outcome'->>'resume'='staging' OR EXISTS (
  SELECT 1 FROM arcnexus_coordination.pending_staging AS effect
  WHERE effect.request_id=workflow_requests.id
)`;
const columns = `id, request, revision, runtime, state, execution, gate, outcome, version::text,
   logical_task IS NOT NULL AS parallel,
   (state='finished' AND COALESCE((${awaitingStaging}),false)) AS reconcilable`;

const cancelledOutcome = { kind: 'cancelled', reason: 'Cancelled by operator', evidence: [] };

type Caller = { remote: string; principal: string };
type Worker = {
  remote: string;
  worker: string;
  runtime?: RuntimeImage;
  request?: string;
};
type RetriedReceipt = WorkflowReceipt & { continuation: ArchitectureContinuation | null };

const idleProject = `NOT EXISTS (
  SELECT 1 FROM arcnexus_coordination.runs WHERE project=$1 AND active=1 AND NOT documentation_only
)`;

/** Persist one authorized command position and its operator answer per project. */
export class WorkflowRequests {
  /** Use the same Coordination database as the project writer. */
  constructor(
    private readonly database: Client,
    private readonly notifications = database,
  ) {}

  /** Subscribe to changes for one trusted project assignment. */
  watch(remote: string | readonly string[], signal: AbortSignal) {
    return subscribeWorkflowRequests(this.notifications, remote, signal);
  }

  /** Follow committed receipt changes independently of launcher wakeups. */
  watchReceipts(remote: string, signal: AbortSignal, receipt?: string) {
    const identity = receipt ? remote + '/' + receipt : remote;
    return subscribeWorkflowRequests(this.notifications, identity, signal, workflowReceiptChannel);
  }

  /** Recover the operator's active command or their most recently submitted result. */
  async current(caller: Caller) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND NOT documentation_only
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
  ) {
    const content = JSON.stringify(request);
    const values = [caller.remote, caller.principal, id, content, revision];
    const entered = await this.database.query<WorkflowReceipt>(
      `
      INSERT INTO ${store} (project,principal,id,request,revision,state,documentation_directories)
      SELECT $1,$2,$3,$4::jsonb,$5,'queued',$6::jsonb
      WHERE EXISTS (SELECT 1 FROM arcnexus_coordination.hosted_projects WHERE project=$1)
      ON CONFLICT DO NOTHING RETURNING ${columns}
      `,
      [...values, JSON.stringify(documentationDirectories ?? null)],
    );
    if (entered.rows[0]) return entered.rows[0];
    const existing = await this.replay(caller, id, request);
    if (!existing) throw new Error('Workflow request is unavailable or the project is busy');
    return existing;
  }

  /** Replay exact admission by ID, or by an authorized contributor selection. */
  async replay(caller: Caller, id: string | undefined, request: unknown) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND ($3::uuid IS NULL OR id=$3) AND request=$4::jsonb AND NOT documentation_only ORDER BY ordinal DESC FETCH FIRST ROW ONLY`,
      [caller.remote, caller.principal, id ?? null, JSON.stringify(request)],
    );
    return rows[0];
  }

  /** List only the caller's retained command receipts in submission order. */
  async list(caller: Caller) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND NOT documentation_only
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
    const { rows } = await this.database.query<{ allowed: boolean }>(
      `SELECT NOT EXISTS (SELECT 1 FROM ${store}
        WHERE project=$1 AND state<>'finished' AND logical_task IS NULL)
        AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.runs
          WHERE project=$1 AND active=1 AND NOT documentation_only AND request_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.pending_staging effect
          JOIN ${store} holder ON holder.id=effect.request_id
          WHERE effect.project=$1 AND holder.logical_task IS NULL) AS allowed`,
      [caller.remote],
    );
    return rows[0]?.allowed ?? false;
  }

  /** Reopen the same execution only when its unresolved staging effect requires reconciliation. */
  async retryIntegration(caller: Caller, id: string) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `UPDATE ${store} SET state='queued',outcome=NULL,cancellation=false,scoped_claim=NULL
       WHERE project=$1 AND principal=$2 AND id=$3 AND state='finished'
         AND (logical_task IS NOT NULL OR scoped_claim=id
           AND arcnexus_coordination.exclusive_publication(request,continuation))
         AND (${awaitingStaging})
       RETURNING ${columns}`,
      [caller.remote, caller.principal, id],
    );
    if (!rows[0]) throw new Error('This workflow has no staging effect to reconcile');
    return rows[0];
  }

  /** Read a receipt in the original initiating operator's scope. */
  async read(caller: Caller, id: string) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND id=$3`,
      [caller.remote, caller.principal, id],
    );
    if (!rows[0]) throw new Error('Workflow request unavailable');
    return rows[0];
  }

  /** Resolve a logical execution to its most recent authorized receipt. */
  async readExecution(caller: Caller, execution: string) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store}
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

  /** Look up the same retry after a lost acknowledgement without requeueing it. */
  async architectureRetry(caller: Caller, execution: string, id: string) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND execution=$3 AND id=$4
         AND continuation IS NOT NULL AND NOT documentation_only`,
      [caller.remote, caller.principal, execution, id],
    );
    return rows[0];
  }

  /** Find the most recent failed Architect receipt with its exact approved delivery checkpoint. */
  async architectureCheckpoint(caller: Caller, execution: string) {
    const {
      rows: [receipt],
    } = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store} WHERE project=$1 AND principal=$2 AND execution=$3 AND NOT documentation_only
       ORDER BY ordinal DESC FETCH FIRST ROW ONLY`,
      [caller.remote, caller.principal, execution],
    );
    if (
      receipt?.state !== 'finished' ||
      (receipt.outcome as { kind?: string } | null)?.kind !== 'failed' ||
      (receipt.request as { command?: string }).command !== 'architecture_update'
    )
      return;
    const { events } = await readImportedTimeline(this.database, caller.remote, execution);
    const frames = events.filter(
      (frame) => frame.taskID === execution && frame.parent === undefined,
    );
    const checkpoint = approvedArchitecture(frames);
    return checkpoint && { receipt, continuation: { ...checkpoint, execution } };
  }

  /** Queue a new receipt from the saved input only while its source receipt is still current. */
  async queueArchitectureRetry(
    caller: Caller,
    id: string,
    source: string,
    continuation: ArchitectureContinuation,
  ) {
    const { rows } = await this.database.query<WorkflowReceipt>(
      `INSERT INTO ${store} (project,principal,id,request,revision,state,execution,documentation_directories,continuation)
       SELECT project,principal,$3,request,revision,'queued',execution,documentation_directories,
         $5::jsonb || jsonb_build_object('source',prior.id,'scopeReceipt',
           CASE WHEN prior.continuation ? 'scopeReceipt' THEN prior.continuation->'scopeReceipt'
                WHEN prior.scoped_claim=prior.id THEN to_jsonb(prior.id) ELSE 'null'::jsonb END)
       FROM ${store} AS prior WHERE project=$1 AND principal=$2 AND id=$4 AND state='finished'
         AND NOT documentation_only AND ${idleProject}
         AND NOT EXISTS (SELECT 1 FROM ${store} AS newer WHERE newer.project=prior.project
           AND newer.execution=prior.execution AND newer.ordinal>prior.ordinal AND NOT newer.documentation_only)
       ON CONFLICT DO NOTHING RETURNING ${columns}`,
      [caller.remote, caller.principal, id, source, JSON.stringify(continuation)],
    );
    return rows[0] ?? this.architectureRetry(caller, continuation.execution, id);
  }

  /** Record a response only for the exact open approval and then make the request runnable. */
  async answer(caller: Caller, id: string, gate: string, answer: string) {
    const values = [caller.remote, caller.principal, id, gate, answer];
    const { rows } = await this.database.query<WorkflowReceipt>(
      `UPDATE ${store} SET state='queued', reply=$5,
          answers=CASE WHEN gate->'review'->>'kind'='architecture'
            THEN answers || jsonb_build_object($4::text,$5::text) ELSE answers END
       WHERE project=$1 AND principal=$2 AND id=$3 AND state='waiting'
         AND NOT documentation_only AND gate->>'id'=$4
         AND (gate->'review'->>'kind' IS DISTINCT FROM 'architecture' OR NOT (answers ? $4))
       RETURNING ${columns}`,
      values,
    );
    if (rows[0]) return rows[0];
    const acknowledged = await this.database.query<WorkflowReceipt>(
      `SELECT ${columns} FROM ${store}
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
      state: 'queued' | 'running';
    }>(
      `SELECT id,revision,state,logical_task IS NOT NULL AS parallel FROM ${store}
       WHERE project=$1 AND NOT documentation_only AND state IN ('queued','running')
       ORDER BY ordinal`,
      [remote],
    );
    return rows;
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
         WHERE project=$1 AND revision=$3 AND state='queued' AND NOT cancellation
           AND NOT documentation_only AND (runtime IS NULL OR runtime=$4::jsonb)
           AND (id=$5::uuid OR ($5 IS NULL AND logical_task IS NULL))
         ORDER BY ordinal LIMIT 1 FOR UPDATE SKIP LOCKED
       ) AND NOT EXISTS (
         SELECT 1 FROM ${store} WHERE project=$1 AND worker=$2 AND state='running'
       )
       RETURNING ${columns},principal,reply,documentation_directories AS "documentationDirectories",continuation`,
      [owner.remote, owner.worker, owner.revision, runtime, owner.request ?? null],
    );
    if (!rows[0]) await this.verifyQueuedImage(owner, runtime);
    return rows[0];
  }

  /** Name the retained prerequisite when the queued command needs a different image. */
  private async verifyQueuedImage(owner: Worker & { revision: string }, runtime: string | null) {
    const { rows } = await this.database.query<{ runtime: RuntimeImage }>(
      `SELECT runtime FROM ${store} WHERE project=$1 AND revision=$2 AND state='queued'
         AND NOT documentation_only AND runtime IS NOT NULL AND runtime IS DISTINCT FROM $3::jsonb
         AND (id=$4::uuid OR ($4 IS NULL AND logical_task IS NULL))`,
      [owner.remote, owner.revision, runtime, owner.request ?? null],
    );
    if (rows[0]) throw imageUnavailable(rows[0].runtime);
  }

  /** Request cancellation while retaining the canonical active run's ownership. */
  async cancel(caller: Caller, id: string) {
    const cancelled = JSON.stringify(cancelledOutcome);
    const { rows } = await this.database.query<WorkflowReceipt>(
      `UPDATE ${store}
       SET cancellation=true,state=CASE WHEN state='running' THEN state ELSE 'finished' END,
           outcome=CASE WHEN state='running' THEN outcome ELSE $4::jsonb END,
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
      `SELECT ${columns},continuation FROM ${store}
       WHERE project=$1 AND worker=$2 AND state='running' AND NOT documentation_only
         AND (id=$3::uuid OR ($3 IS NULL AND logical_task IS NULL))`,
      [owner.remote, owner.worker, owner.request ?? null],
    );
    const request = rows[0];
    if (!request || !(await confirmStopped(owner.worker))) return false;
    if (
      request.runtime &&
      (request.runtime.image !== owner.runtime?.image ||
        request.runtime.base !== owner.runtime.base)
    )
      throw imageUnavailable(request.runtime);
    const retired = await recoverWriter(this.database, owner, request);
    if (!retired && (await finishRetainedRound(this.database, owner, request.id))) return true;
    const terminal = !retired && (await this.recoveredOutcome(owner, request));
    if (terminal) await this.settle(owner, request.id, terminal);
    else await this.resume(owner, request.id);
    return true;
  }

  /** Recover an already recorded terminal result after loss between journal and receipt commits. */
  private async recoveredOutcome(owner: Worker, request: RetriedReceipt) {
    if (!request.execution) return;
    const command = request.request as { command: string; goal?: string };
    if (command.command === 'task_run' && command.goal === undefined) {
      const { rows } = await this.database.query(
        `SELECT id FROM arcnexus_coordination.rounds WHERE project=$1 AND namespace='task' AND finished=0`,
        [owner.remote],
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
    if (!outcome || ['blocked', 'cancelled'].includes(outcome.kind)) return;
    return outcome;
  }

  /** Resume the exact command and answer or finish a retained operator cancellation. */
  private async resume(owner: Worker, id: string) {
    await this.database.query(
      `UPDATE ${store}
       SET worker=NULL,state=CASE WHEN cancellation THEN 'finished' ELSE 'queued' END,
           outcome=CASE WHEN cancellation THEN $4::jsonb ELSE outcome END,
           gate=CASE WHEN cancellation THEN NULL ELSE gate END,
           reply=CASE WHEN cancellation THEN NULL ELSE reply END
       WHERE project=$1 AND worker=$2 AND id=$3 AND state='running'`,
      [owner.remote, owner.worker, id, JSON.stringify(cancelledOutcome)],
    );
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
      `UPDATE ${store} SET state=$4,outcome=$5::jsonb,gate=$6::jsonb,worker=NULL,reply=NULL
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

function approvedArchitecture(events: readonly { observation: unknown; run: number }[]) {
  let delivery: { proposal: string; baseline: string } | undefined;
  let afterRun: number | undefined;
  let decision: { action?: string; id?: string; baseline?: string } | undefined;
  for (const { observation, run } of events) {
    const event = observation as {
      architectureDecision?: typeof decision;
      architectureDelivery?: string;
      outcome?: { kind?: string };
    } | null;
    if (event?.architectureDecision) decision = event.architectureDecision;
    if (
      event?.architectureDelivery &&
      decision?.action === 'approve' &&
      decision.id === event.architectureDelivery &&
      decision.baseline
    )
      delivery = { proposal: decision.id, baseline: decision.baseline };
    const kind = event?.outcome?.kind;
    if (kind === 'failed') afterRun = run;
    else if (kind && kind !== 'blocked') {
      delivery = undefined;
      afterRun = undefined;
    }
  }
  if (delivery && afterRun !== undefined) return { ...delivery, afterRun };
}

function imageUnavailable(runtime: RuntimeImage) {
  return new Error('The workflow requires its pinned Host image ' + runtime.image);
}
