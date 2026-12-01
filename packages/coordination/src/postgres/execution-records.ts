import type { Client } from 'pg';
import type { ExecutionPhase, ExecutionReference } from '../execution-resources.js';
import { projectJournals } from './retired-discovery.js';

function capturedRevision(alias: string, phase: string) {
  return `CASE ${phase}::text
        WHEN 'run' THEN ${alias}.content::jsonb#>>'{taskExecution,revision}'
        WHEN 'plan' THEN COALESCE(${alias}.content::jsonb#>>'{planningExecution,revision}',
          CASE WHEN ${alias}.content::jsonb ? 'plannerProposal' THEN ${alias}.content::jsonb->>'revision' END)
        WHEN 'architect' THEN COALESCE(${alias}.content::jsonb#>>'{architectureExecution,revision}',
          ${alias}.content::jsonb#>>'{architectureProposal,proposal,baseline}',
          CASE WHEN ${alias}.content::jsonb ? 'architectureAssessment' THEN ${alias}.content::jsonb->>'baseline' END)
      END`;
}

const executions = `
  WITH captured AS (
    SELECT DISTINCT ON (r.task_id) r.project, r.task_id AS execution, marker.revision, r.goal,
      e.content::jsonb#>>'{taskExecution,goalId}' AS goal_record
    FROM arcnexus_coordination.events e JOIN arcnexus_coordination.runs r
      ON r.project=e.project AND r.id=e.run
    CROSS JOIN LATERAL (
      SELECT ${capturedRevision('e', '$4')} AS revision
    ) marker
    WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL AND ($2::text IS NULL OR r.task_id=$2)
      AND marker.revision IS NOT NULL
    ORDER BY r.task_id,(r.project=$1) DESC,r.id DESC,e.id DESC
  ), latest AS (
    SELECT DISTINCT ON (project,task_id) project, task_id, id, active
    FROM arcnexus_coordination.runs
    WHERE project IN ${projectJournals} AND task_id IS NOT NULL
    ORDER BY project,task_id,id DESC
  )
  SELECT captured.execution, captured.revision, latest.id::text AS attempt, (latest.active = 1) AS active,
         LEAST(min(e.recorded_at), min(e.content::jsonb#>>'{invocation,startedAt}')) AS "startedAt",
         max(e.recorded_at) AS "updatedAt",
         CASE WHEN $4 = 'run' THEN jsonb_build_object(
           'instruction', captured.goal,
           'goalId', captured.goal_record,
           'result', (array_agg(e.content::jsonb#>>'{outcome,kind}' ORDER BY e.id DESC)
             FILTER (WHERE e.run = latest.id AND e.content::jsonb#>>'{outcome,kind}' IS NOT NULL))[1]
         ) END AS task
  FROM captured JOIN latest ON latest.project=captured.project AND latest.task_id=captured.execution
  LEFT JOIN LATERAL (
    SELECT max(prior.run) AS run
    FROM arcnexus_coordination.runs r
    JOIN arcnexus_coordination.events prior ON prior.project=r.project AND prior.run=r.id
    WHERE $4 <> 'run' AND r.project=latest.project AND r.task_id=latest.task_id AND r.id<latest.id
      AND jsonb_typeof(prior.content::jsonb#>'{outcome,kind}')='string'
      AND prior.content::jsonb#>>'{outcome,kind}'<>'blocked'
      AND ($4 <> 'architect' OR prior.content::jsonb#>>'{outcome,kind}'<>'failed' OR (
        SELECT e.content::jsonb ? 'architectureDelivery'
        FROM arcnexus_coordination.events e
        JOIN arcnexus_coordination.runs attempt ON attempt.project=e.project AND attempt.id=e.run
        WHERE attempt.project=r.project AND attempt.task_id=r.task_id AND e.id<prior.id
          AND (e.content::jsonb ? 'architectureDelivery'
            OR e.content::jsonb#>>'{outcome,kind}' NOT IN ('failed', 'blocked'))
        ORDER BY e.id DESC LIMIT 1
      ) IS NOT TRUE)
  ) previous ON true
  LEFT JOIN arcnexus_coordination.runs recorded
    ON recorded.project=latest.project AND recorded.task_id=latest.task_id
    AND (previous.run IS NULL OR recorded.id>previous.run)
    AND recorded.id<=latest.id
  LEFT JOIN arcnexus_coordination.events e ON e.project=latest.project AND e.run=recorded.id
  GROUP BY captured.execution,captured.revision,captured.goal,captured.goal_record,latest.project,latest.id,latest.active
  ORDER BY "updatedAt" DESC NULLS LAST,(latest.project=$1) DESC,latest.id DESC
  LIMIT $3
`;

/** Resolve the current or pinned execution in the authorized phase. */
export async function readExecutionReference(
  database: Client,
  project: string,
  phase: ExecutionPhase,
  execution?: string,
) {
  const { rows } = await database.query<ExecutionReference>(executions, [
    project,
    execution ?? null,
    1,
    phase,
  ]);
  return rows[0];
}

/** List each retained execution once, including across resumed attempts. */
export async function listExecutionReferences(
  database: Client,
  project: string,
  phase: ExecutionPhase,
) {
  return (await database.query<ExecutionReference>(executions, [project, null, null, phase])).rows;
}

/** Accept a revision captured by this phase or delivered by its recorded staging merge. */
export async function hasExecutionRevision(
  database: Client,
  project: string,
  phase: ExecutionPhase,
  revision: string,
) {
  const { rows } = await database.query<{ allowed: boolean }>(
    `WITH matching_delivery AS MATERIALIZED (
       SELECT DISTINCT project, run FROM arcnexus_coordination.events
       WHERE project IN ${projectJournals}
         AND content::jsonb#>>'{outcome,kind}'='merged'
         AND content::jsonb#>>'{outcome,commit}'=$2
     )
     SELECT EXISTS (
       SELECT 1 FROM arcnexus_coordination.events e
       WHERE project IN ${projectJournals} AND (${capturedRevision('e', '$3')})=$2
       UNION ALL
       SELECT 1 FROM matching_delivery JOIN arcnexus_coordination.events e USING (project, run)
       WHERE (${capturedRevision('e', '$3')}) IS NOT NULL
     ) AS allowed`,
    [project, revision, phase],
  );
  return rows[0]?.allowed ?? false;
}
