import { z } from 'zod';
import { improvementRecord } from '../../../architecture/src/improvement.js';
import { comparableAssessmentSelection, summarizeAssessment } from '../assessment-comparison.js';
import type { HistoryDatabase } from './artifacts.js';
import { readComponentSurvey } from './component-survey.js';
import { projectJournals } from './retired-discovery.js';

const priorAssessment = `
  SELECT r.task_id AS execution, e.id::text AS sequence,
    e.content::jsonb->'architectureOptimization' AS assessment
  FROM arcnexus_coordination.events e
  JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
  JOIN LATERAL (
    SELECT a.content::jsonb->'nativeStarted' AS actor
    FROM arcnexus_coordination.events a
    WHERE a.project=e.project AND a.run=e.run AND a.id<e.id
      AND a.content::jsonb#>>'{nativeStarted,component}'=$2
      AND a.content::jsonb#>>'{nativeStarted,activity}'=$3
    ORDER BY a.id DESC FETCH FIRST ROW ONLY
  ) started ON true
  JOIN LATERAL (
    SELECT f.content::jsonb#>>'{outcome,kind}' AS kind
    FROM arcnexus_coordination.runs completed
    JOIN arcnexus_coordination.events f ON f.project=completed.project AND f.run=completed.id
    WHERE completed.project=r.project AND completed.task_id=r.task_id
      AND f.id>e.id AND f.id<$8 AND f.content::jsonb ? 'outcome'
    ORDER BY f.id DESC FETCH FIRST ROW ONLY
  ) finished ON finished.kind IN ('satisfied','planned','merged')
  WHERE r.project IN ${projectJournals} AND r.task_id<>$9 AND e.id<$8
    AND e.content::jsonb#>>'{architectureOptimization,mode}'='general'
    AND (e.content::jsonb#>>'{architectureOptimization,revision}'<>$4)=$10::boolean
    AND started.actor->>'profile'=$5 AND started.actor->>'model'=$6
    AND started.actor->>'reasoning'=$7
  ORDER BY e.id DESC FETCH FIRST ROW ONLY
`;

/** Select the latest completed assessment on the requested revision relation and matching actor settings. */
export async function readComparableAssessment(
  database: HistoryDatabase,
  project: string | undefined,
  input: z.output<typeof comparableAssessmentSelection>,
) {
  if (!project) throw new Error('Project history is unavailable');
  const { component, activity } = input;
  const row = await priorReport(database, project, input);
  if (!row) return null;
  const assessment = summarizeAssessment(
    { execution: row.execution, sequence: row.sequence },
    improvementRecord.parse(row.assessment),
  );
  const { components } = await readComponentSurvey(database, project, {
    component,
    activity,
    execution: row.execution,
    through: row.sequence,
  });
  return { assessment, effort: components[0] ?? null };
}

async function priorReport(
  database: HistoryDatabase,
  project: string,
  input: z.output<typeof comparableAssessmentSelection>,
) {
  const { component, activity, revision, profile, model, reasoning, before, execution } = input;
  const {
    rows: [row],
  } = await database.query<{ execution: string; sequence: string; assessment: unknown }>(
    priorAssessment,
    [
      project,
      component,
      activity,
      revision,
      profile,
      model,
      reasoning,
      before,
      execution,
      String(input.comparison === 'different-revision'),
    ],
  );
  return row;
}
