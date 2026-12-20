import { z } from 'zod';
import { summarizeComponents, surveySelection } from '../component-survey.js';
import type { JournalEvent } from '../journal-types.js';
import type { HistoryDatabase } from './artifacts.js';
import { projectJournals } from './retired-discovery.js';

const events = `
  SELECT e.id::text AS sequence, r.id AS run, r.task_id AS "taskID", r.goal_id AS "goalID",
    r.parent_id AS parent, e.recorded_at AS timestamp, event AS observation
  FROM arcnexus_coordination.events e
  JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
  CROSS JOIN LATERAL (SELECT e.content::jsonb AS event) AS parsed
  WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL
    AND ($2::text IS NULL OR r.task_id=$2)
    AND ($3::bigint IS NULL OR e.id<=$3)
    AND (
      event ?| ARRAY['nativeStarted','nativeFinished','check','projectRequest','architectureAssessment',
                     'architectureResponseRepair','reviewerResponseRepair','reviewerCitationRepair',
                     'researchResponseRepair','directorResponseRepair','plannerResponseRepair','reflectionRepair']
      OR event#>>'{nativeEvent,event,type}' IN ('turn.completed','thread.model')
      OR event#>>'{activation,outcome,kind}' IN ('repair','completed')
      OR event#>>'{operation,phase}'='refused'
      OR event ?| ARRAY['editReceipt','architectureWrite','plannerEdits','edits']
    )
  ORDER BY e.id
`;

/** Query journal signals within the caller's canonical project and requested window. */
export async function readComponentSurvey(
  database: HistoryDatabase,
  project: string | undefined,
  input: z.output<typeof surveySelection>,
) {
  if (!project) throw new Error('Project history is unavailable');
  if (input.after && input.through && BigInt(input.after) > BigInt(input.through))
    throw new Error('Project survey sequence range is reversed');
  const { rows } = await database.query<JournalEvent>(events, [
    project,
    input.execution ?? null,
    input.through ?? null,
  ]);
  return summarizeComponents(
    rows.map((row) => ({
      ...row,
      run: Number(row.run),
      parent: row.parent == null ? undefined : Number(row.parent),
    })),
    input,
  );
}
