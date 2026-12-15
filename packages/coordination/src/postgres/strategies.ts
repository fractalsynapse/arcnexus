import { z } from 'zod';
import type { historySelections } from '../../../architecture/src/index.js';
import { executionEconomics } from '../execution-economics.js';
import type { JournalEvent } from '../journal-types.js';
import type { HistoryDatabase } from './artifacts.js';
import { projectJournals } from './retired-discovery.js';

type Selection = z.output<typeof historySelections.strategies>;
const assignment = z.object({
  owner: z.string(),
  id: z.string(),
  contribution: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
});
const planned = z.object({ plan: z.object({ milestones: z.array(assignment) }) });

// Do not load prompt bodies, model answers or raw tool transcripts to compare contribution choices.
const statement = `
 SELECT e.id::text AS sequence, r.id AS run, r.task_id AS "taskID", r.goal_id AS "goalID",
 e.recorded_at AS timestamp,event AS observation
 FROM arcnexus_coordination.events e JOIN arcnexus_coordination.runs r ON (e.project,e.run)=(r.project,r.id)
 CROSS JOIN LATERAL (SELECT e.content::jsonb AS event) AS parsed
 WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL AND ($2::text IS NULL OR r.task_id=$2)
 AND (event ?| ARRAY['plan','assignmentActivity','phase','check','projectRequest','verdict','outcome','activation','candidateCheckFailure','nativeStarted','nativeFinished']
 OR event#>>'{nativeEvent,event,type}' IN ('turn.completed','thread.model'))
 ORDER BY e.id`;

/** Return separate recorded examples, never treat an unexecuted plan as successful work. */
export async function readStrategies(
  database: HistoryDatabase,
  project: string | undefined,
  input: Selection,
) {
  if (!project) throw new Error('Project history is unavailable');
  const { rows } = await database.query<JournalEvent>(statement, [
    project,
    input.execution ?? null,
  ]);
  const runs = new Map<string, JournalEvent[]>();
  for (const row of rows) {
    const entries = runs.get(row.taskID) ?? [];
    entries.push({ ...row, run: Number(row.run) });
    runs.set(row.taskID, entries);
  }
  return {
    executions: Array.from(runs, ([execution, events]) => history(execution, events, input)).filter(
      (item) => item !== undefined,
    ),
  };
}

function history(execution: string, events: JournalEvent[], input: Selection) {
  const selected = ({ owner, contribution }: { owner: string; contribution?: string }) =>
    (!input.component || input.component === owner) &&
    (!input.contribution || input.contribution === contribution);
  const plans = recordedPlans(events);
  const plan = plans.at(-1)?.milestones.filter(selected) ?? [];
  const { analysis, delivery, outcome, measurements, through } = executionEconomics(
    events,
    execution,
  );
  const contributions = analysis.contributions.filter(selected);
  if (!plan.length && !contributions.length) return;
  const { input_tokens, cached_input_tokens, output_tokens } = measurements.usage;
  return {
    execution,
    through,
    plan,
    planSequence: plans.at(-1)?.sequence,
    planVersions: plans.length,
    contributions,
    outcome: outcome?.kind,
    firstPass: delivery.firstPass,
    supplierWaits: analysis.suppliers.filter((wait) =>
      contributions.some((c) => c.milestone === wait.milestone || c.milestone === wait.caller),
    ),
    executionTokens: { input_tokens, cached_input_tokens, output_tokens },
  };
}

function recordedPlans(events: JournalEvent[]) {
  return events.flatMap(({ observation, sequence }) => {
    const plan = planned.safeParse(observation).data?.plan;
    return plan ? [{ sequence, milestones: plan.milestones }] : [];
  });
}
