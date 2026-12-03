import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import type {
  RefinementYieldAcknowledgment,
  RefinementYieldBoundary,
} from '../../../workflow/src/index.js';
import { lockHostedProject } from './session-schema.js';
import { retainedStagingEffect } from './workflow-receipt-query.js';

type Owner = { remote: string; worker: string; request?: string };

/** Commit a nonterminal continuation and release through the existing receipt and journal. */
export class WorkflowYield {
  /** Share the receipt service's database connection and project transaction lock. */
  constructor(private readonly database: Client) {}

  /** Return only committed acknowledgments, including the original receipt on exact replay. */
  async acknowledge(owner: Owner, boundary: RefinementYieldBoundary) {
    if (owner.request !== boundary.admission || !boundary.reconciliation.length) return;
    await this.database.query('BEGIN');
    try {
      await this.database.query(lockHostedProject, [owner.remote]);
      const prior = await this.replay(owner, boundary);
      const result = prior ?? (await this.commit(owner, boundary));
      await this.database.query('COMMIT');
      return result;
    } catch (error) {
      await this.database.query('ROLLBACK');
      throw error;
    }
  }

  /** Read the canonical event instead of inventing another acknowledgment on restart. */
  private async replay(owner: Owner, boundary: RefinementYieldBoundary) {
    const { rows } = await this.database.query<{ acknowledgment: RefinementYieldAcknowledgment }>(
      `SELECT e.content::jsonb->'yield' AS acknowledgment
       FROM arcnexus_coordination.events e JOIN arcnexus_coordination.runs r
         ON r.project=e.project AND r.id=e.run
       WHERE r.project=$1 AND r.request_id=$2 AND r.task_id=$3
         AND e.content::jsonb->'yield'->'boundary'=$4::jsonb
       ORDER BY e.id DESC FETCH FIRST ROW ONLY`,
      [owner.remote, owner.request, boundary.invocation, JSON.stringify(boundary)],
    );
    return rows[0]?.acknowledgment;
  }

  /** Validate retained success and current ownership before any release is possible. */
  private async commit(owner: Owner, boundary: RefinementYieldBoundary) {
    const root = await this.eligible(owner, boundary);
    if (!root) return;
    const acknowledgment: RefinementYieldAcknowledgment = {
      receipt: randomUUID(),
      boundary,
      evidence: boundary.reconciliation,
    };
    await this.database.query(
      `INSERT INTO arcnexus_coordination.events(project,run,content,recorded_at)
       VALUES ($1,$2,$3,$4)`,
      [owner.remote, root, JSON.stringify({ yield: acknowledgment }), new Date().toISOString()],
    );
    await this.release(owner, root);
    return acknowledgment;
  }

  /** Require the exact successful child and no unfinished child or uncertain publication. */
  private async eligible(owner: Owner, boundary: RefinementYieldBoundary) {
    const { rows } = await this.database.query<{ id: string }>(eligibleBoundary, [
      owner.remote,
      owner.request,
      owner.worker,
      boundary.invocation,
      boundary.continuation.total,
      boundary.child.identity,
      JSON.stringify(boundary.child.outcome),
    ]);
    return rows[0]?.id;
  }

  /** Fence the released writer without manufacturing a terminal outcome. */
  private async release(owner: Owner, root: string) {
    await this.database.query(
      'UPDATE arcnexus_coordination.runs SET active=0 WHERE project=$1 AND id=$2',
      [owner.remote, root],
    );
    await this.database.query(
      `UPDATE arcnexus_coordination.workflow_requests SET state='queued',worker=NULL
       WHERE project=$1 AND id=$2 AND worker=$3 AND state='running'`,
      [owner.remote, owner.request, owner.worker],
    );
  }
}

/** Match admission and retained child success under the project lock. */
const eligibleBoundary = `WITH RECURSIVE descendants(task_id) AS (
  SELECT task_id FROM arcnexus_coordination.runs
  WHERE project=$1 AND request_id=$2 AND task_id=$4 AND parent_id IS NULL
  UNION
  SELECT child.task_id FROM arcnexus_coordination.runs child
  JOIN arcnexus_coordination.runs parent ON parent.project=child.project AND parent.id=child.parent_id
  JOIN descendants ON descendants.task_id=parent.task_id
  WHERE child.project=$1 AND child.request_id=$2 AND parent.request_id=$2
)
SELECT r.id FROM arcnexus_coordination.runs r
       JOIN arcnexus_coordination.workflow_requests w ON w.id=r.request_id
       WHERE r.project=$1 AND w.id=$2 AND w.worker=$3 AND w.state='running'
         AND w.scoped_claim=w.id AND NOT w.cancellation AND w.gate IS NULL
         AND w.request->>'command'='refine' AND w.request->>'rounds'=$5
         AND r.task_id=$4 AND r.parent_id IS NULL AND r.active=1
         AND r.lease::jsonb->>'worker'=$3
         AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.runs c
           WHERE c.project=r.project AND c.request_id=w.id AND c.parent_id IS NOT NULL AND c.active=1)
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.runs c
           JOIN arcnexus_coordination.events e ON e.project=c.project AND e.run=c.id
           WHERE c.project=r.project AND c.request_id=w.id AND c.task_id=$6 AND c.active=0
             AND c.task_id IN (SELECT task_id FROM descendants)
             AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.runs newer
               WHERE newer.project=c.project AND newer.request_id=c.request_id
                 AND newer.task_id=c.task_id AND newer.id>c.id)
             AND e.content::jsonb->'outcome'=$7::jsonb)
         AND NOT EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests
           WHERE project=r.project AND id=w.id AND (${retainedStagingEffect}))
         AND EXISTS (SELECT 1 FROM arcnexus_coordination.workflow_requests ready
           WHERE ready.project=r.project AND ready.state='queued' AND NOT ready.cancellation
             AND ready.gate IS NULL AND ready.request->>'command'='task_run'
             AND jsonb_typeof(ready.request->'goal')='string')`;
