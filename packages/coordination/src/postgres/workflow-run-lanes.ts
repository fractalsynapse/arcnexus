import type { Client } from 'pg';
import type { WorkflowRunLane } from '../workflow-run-lane.js';

export const workflowRequestStore = 'arcnexus_coordination.workflow_requests';

/** List the caller's focused work without fetching unrelated outcomes or question bodies. */
export async function readRunLanes(database: Client, project: string, principal: string) {
  const { rows } = await database.query<WorkflowRunLane>(
    `SELECT id, execution, state, request->>'goal' AS instruction,
            request->>'standingGoal' AS "goalId", outcome->>'kind' AS result
     FROM ${workflowRequestStore} WHERE project=$1 AND principal=$2 AND NOT documentation_only
       AND request->>'command'='task_run' AND request->>'goal' IS NOT NULL
     ORDER BY ordinal DESC`,
    [project, principal],
  );
  return rows;
}
