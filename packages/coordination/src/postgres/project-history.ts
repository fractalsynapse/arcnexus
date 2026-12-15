import { readStrategies } from './strategies.js';
import {
  historySelections as selections,
  historyTypes as types,
} from '../../../architecture/src/index.js';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import { comparableAssessmentSelection, measuredAssessment } from '../assessment-comparison.js';
import { componentSurvey, surveySelection } from '../component-survey.js';
import { readStoredArtifact, type HistoryDatabase } from './artifacts.js';
import { readComparableAssessment } from './assessment-comparison.js';
import { executionEconomics, economicSummary } from '../execution-economics.js';
import { readImportedTimeline } from './read-timeline.js';
import { workflowRequestStore } from './workflow-run-lanes.js';
import { readScorecard } from './architect-scorecard.js';
import { readComponentSurvey } from './component-survey.js';
import { executionJournal, projectJournals } from './retired-discovery.js';
import {
  findingsSelection,
  projectFindingsResult,
  readProjectFindings,
} from './project-findings.js';

const { search, observation: observationSelection, artifact: artifactSelection } = selections;
const kind = search.shape.kind;
const sequence = observationSelection.shape.sequence;
const catalog = dataOperation(
  z.strictObject({}),
  z.strictObject({
    types: z.array(z.strictObject({ kind, description: z.string() })),
    operations: z.record(z.string(), z.unknown()),
  }),
  () => ({
    types: kind.options.map((kind) => ({ kind, description: types[kind] })),
    operations: Object.fromEntries(
      Object.entries(selections).map(([action, schema]) => [action, z.toJSONSchema(schema)]),
    ),
  }),
);
const receipt = z.strictObject({
  receipt: z.string(),
  sequence,
  execution: z.string().nullable(),
  revision: z.string(),
  command: z.string(),
  state: z.string(),
  outcome: z.string().nullable(),
  commit: z.string().nullable(),
});
const reference = z.strictObject({
  execution: z.string(),
  sequence,
  timestamp: z.string().nullable(),
  summary: z.string(),
});

const artifactMatch = reference.extend({
  digest: z.string(),
  matchedBy: z.enum(['name', 'content']).optional(),
});

const observationRecord = reference
  .omit({ summary: true })
  .extend({ observation: z.record(z.string(), z.unknown()) });

const fields = {
  outcome: ['outcome'],
  check: ['check', 'stagingCheck'],
  handoff: ['projectRequest', 'projectReply', 'escalation', 'activation', 'plan'],
  proposal: [
    'architectureProposal',
    'architectureDecision',
    'stewardProposal',
    'stewardProposals',
    'stewardDisposition',
  ],
  activity: ['nativeStarted', 'nativeFinished'],
  artifact: ['artifact'],
  reflection: ['reflectionPending', 'reflectionFailure', 'reflectionCompleted'],
} as const;

const receipts = `
  SELECT id::text AS receipt, ordinal::text AS sequence, execution, revision,
    request->>'command' AS command, state, outcome->>'kind' AS outcome, outcome->>'commit' AS commit
  FROM arcnexus_coordination.workflow_requests
  WHERE project=$1 AND (NOT documentation_only OR state='finished')
    AND ($2::text IS NULL OR execution=$2)
    AND ($3::bigint IS NULL OR ordinal>$3)
    AND ($4::bigint IS NULL OR ordinal<=$4)
    AND ($5::text IS NULL OR to_tsvector('simple', concat_ws(' ', id, execution, revision, state, request, outcome))
      @@ websearch_to_tsquery('simple', $5))
  ORDER BY ordinal DESC
`;

// Resolve both ends before applying the caller's lower cursor or text filter.
const participatingHandoff = `
    AND (key <> 'plan' OR EXISTS (
      SELECT 1 FROM matched m
      WHERE m.journal=ranked.journal AND m.execution=ranked.execution
        AND ((m.key='projectRequest' AND m.value->>'kind'='supplier')
          OR (m.key='activation' AND m.value#>>'{outcome,kind}'='supplier'))
    ))
    AND (key <> 'activation' OR EXISTS (
      SELECT 1 FROM matched m
      WHERE m.journal=ranked.journal AND m.execution=ranked.execution
        AND m.key='activation' AND m.value#>>'{outcome,kind}'='supplier' AND m.id<=ranked.id
        AND (
          (m.value#>>'{outcome,milestone}'=ranked.value->>'milestone'
            AND m.value#>>'{outcome,owner}'=ranked.value->>'owner')
          OR (m.value->>'milestone'=ranked.value->>'milestone'
            AND m.value->>'owner'=ranked.value->>'owner' AND m.value->>'step'=ranked.value->>'step')
        )
    ))`;

const historyRecords = `
  WITH matched AS (
    SELECT r.project AS journal, r.task_id AS execution, e.id, e.recorded_at AS timestamp,
      field.key, field.value, stored.text_content, stored.contents, stored.digest,
      regexp_replace(stored.reference, '^.*/', '') AS filename
    FROM arcnexus_coordination.runs r
    JOIN arcnexus_coordination.events e ON e.project=r.project AND e.run=r.id
    CROSS JOIN LATERAL (
      SELECT k AS key, CASE WHEN k='check' AND e.content::jsonb ? 'scope'
        THEN (e.content::jsonb->k) || jsonb_build_object('scope',e.content::jsonb->'scope')
        ELSE e.content::jsonb->k END AS value
      FROM jsonb_array_elements_text($6::jsonb) AS k WHERE e.content::jsonb ? k LIMIT 1
    ) field
    LEFT JOIN arcnexus_coordination.artifacts stored ON field.key='artifact'
      AND stored.project=$1 AND stored.execution=r.task_id AND stored.reference=field.value#>>'{}'
    WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL
      AND ($2::text IS NULL OR r.task_id=$2)
      AND ($4::bigint IS NULL OR e.id<=$4)
      AND (field.key<>'artifact' OR stored.reference IS NOT NULL)
  ), ranked AS (
    SELECT matched.*, strpos(lower(filename), lower($5)) > 0 AS named, row_number() OVER (
      PARTITION BY execution ORDER BY (journal=$1) DESC, id DESC
    ) AS newest
    FROM matched
  )
`;

const observations = ({ kind, query }: z.output<typeof search>) => `
  ${historyRecords}
  SELECT execution, id::text AS sequence, timestamp,
    ${kind === 'artifact' ? 'digest,' : ''}
    ${kind === 'artifact' && query ? `CASE WHEN named THEN 'name' ELSE 'content' END AS "matchedBy",` : ''}
    COALESCE(
      CASE WHEN key='activation' THEN concat_ws(' ',value->>'owner',value->>'milestone',
        value->>'step',value#>>'{outcome,kind}',value#>>'{outcome,owner}',value#>>'{outcome,milestone}')
      WHEN key='plan' THEN concat_ws(' ', 'plan', (
        SELECT string_agg(concat_ws('/', item->>'owner', item->>'id'), ' ' ORDER BY ordinal)
        FROM jsonb_array_elements(value->'milestones') WITH ORDINALITY AS ms(item, ordinal)
      ))
      WHEN key='check' THEN concat_ws(' ',value#>>'{scope,owner}',value#>>'{scope,activity}',
        value->>'id',value->>'status') END,
      value->>'kind', value->>'id', value->>'component', value->>'reason',
             value#>>'{proposal,purpose}',
             filename, key) AS summary
  FROM ranked
  WHERE ($3::bigint IS NULL OR id>$3)
    AND (key<>'outcome' OR newest=1)
    ${kind === 'handoff' ? participatingHandoff : ''}
    AND ($5::text IS NULL OR CASE WHEN key='artifact' THEN
      named OR CASE WHEN text_content THEN strpos(lower(convert_from(contents,'UTF8')), lower($5)) > 0 ELSE false END
    ELSE arcnexus_coordination.history_matches(value::text, $5) END)
  ORDER BY id DESC
`;

type Resolve = (scope: DataScope) => Promise<string | undefined>;

/** Discover and read canonical project records directly from the hosted journal. */
export function projectHistoryDataPlugin(database: Client, resolve: Resolve) {
  return {
    inject: ['data'],
    apply(context: Context) {
      const operations = historyOperations(database, resolve);
      context.effect(() => context.data.register({ id: 'project-history', operations }));
    },
  };
}

export function historyOperations(database: HistoryDatabase, resolve: Resolve) {
  return {
    catalog,
    search: dataOperation(
      search,
      z.strictObject({ entries: z.array(z.union([receipt, artifactMatch, reference])) }),
      async (scope, input) => searchHistory(database, await resolve(scope), input),
    ),
    findings: dataOperation(findingsSelection, projectFindingsResult, async (scope, input) =>
      readProjectFindings(database, await resolve(scope), input),
    ),
    survey: dataOperation(surveySelection, componentSurvey, async (scope, input) =>
      readComponentSurvey(database, await resolve(scope), input),
    ),
    strategies: strategiesOperation(database, resolve),
    economics: economicsOperation(database, resolve),
    scorecard: scorecardOperation(database, resolve),
    'comparable-assessment': dataOperation(
      comparableAssessmentSelection,
      measuredAssessment.nullable(),
      async (scope, input) => readComparableAssessment(database, await resolve(scope), input),
    ),
    observation: dataOperation(observationSelection, observationRecord, async (scope, input) =>
      readObservation(database, await resolve(scope), input),
    ),
    artifact: artifactOperation(database, resolve),
  };
}

function artifactOperation(database: HistoryDatabase, resolve: Resolve) {
  return dataOperation(
    artifactSelection,
    z.strictObject({
      base64: z.string().optional(),
      text: z.string().optional(),
      digest: z.string(),
      size: z.string(),
    }),
    async (scope, input) => {
      const { base64, digest, size } = await readStoredArtifact(
        database,
        await resolve(scope),
        input,
      );
      if (input.encoding !== 'utf8') return { base64, digest, size };
      const text = new TextDecoder('utf8').decode(Buffer.from(base64, 'base64'));
      return { text, digest, size };
    },
  );
}

async function searchHistory(
  database: HistoryDatabase,
  project: string | undefined,
  input: z.output<typeof search>,
) {
  if (!project) throw new Error('Project history is unavailable');
  const values = [
    project,
    input.execution ?? null,
    input.after ?? null,
    input.through ?? null,
    input.query ?? null,
  ];
  const result =
    input.kind === 'receipt'
      ? await database.query<z.output<typeof receipt>>(receipts, values)
      : await database.query<z.output<typeof reference>>(observations(input), [
          ...values,
          JSON.stringify(fields[input.kind]),
        ]);
  return { entries: result.rows };
}

async function readObservation(
  database: HistoryDatabase,
  project: string | undefined,
  input: z.output<typeof observationSelection>,
) {
  const { rows } = await database.query<z.output<typeof observationRecord>>(
    `SELECT r.task_id AS execution, e.id::text AS sequence,
            e.recorded_at AS timestamp,
            CASE WHEN $4::text IS NULL THEN e.content::jsonb
              ELSE jsonb_build_object($4::text,e.content::jsonb->$4::text) END AS observation
     FROM arcnexus_coordination.events e
     JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
     WHERE e.project=(${executionJournal}) AND r.task_id=$2 AND e.id=$3 AND ($4::text IS NULL OR e.content::jsonb ? $4::text)`,
    [project ?? null, input.execution, input.sequence, input.field ?? null],
  );
  if (!rows[0]) throw new Error('Project observation is unavailable');
  return rows[0];
}

function economicsOperation(database: HistoryDatabase, resolve: Resolve) {
  return dataOperation(
    selections.economics,
    z.object({ execution: z.string() }).passthrough(),
    async (scope, { execution, against, summary }) => {
      const project = await resolve(scope);
      if (!project) throw new Error('Project unavailable');
      const current = await scopedEconomics(database, project, execution);
      const comparison = against ? await scopedEconomics(database, project, against) : undefined;
      const compact = summary === true || summary === 'true';
      return {
        ...(compact ? economicSummary(current) : current),
        operatorReasons: current.operatorReasons,
        ...(comparison && {
          comparison: {
            ...economicSummary(comparison),
            operatorReasons: comparison.operatorReasons,
          },
        }),
      };
    },
  );
}

async function scopedEconomics(database: HistoryDatabase, project: string, execution: string) {
  const { events } = await readImportedTimeline(database, project, execution);
  if (!events.some((frame) => frame.taskID === execution)) throw new Error('Execution unavailable');
  const { rows } = await database.query<{ reason: string }>(
    `SELECT outcome->>'operatorReason' AS reason FROM ${workflowRequestStore} WHERE project=$1 AND execution=$2 AND cancellation AND outcome ? 'operatorReason' ORDER BY ordinal DESC`,
    [project, execution],
  );
  return {
    ...executionEconomics(events, execution),
    operatorReasons: rows.map((row) => row.reason),
  };
}

function scorecardOperation(database: HistoryDatabase, resolve: Resolve) {
  return dataOperation(
    selections.scorecard,
    z.object({ version: z.literal(1), execution: z.string() }).passthrough(),
    async (scope, { execution }) => readScorecard(database, await resolve(scope), execution),
  );
}

function strategiesOperation(database: HistoryDatabase, resolve: Resolve) {
  return dataOperation(
    selections.strategies,
    z.strictObject({ executions: z.array(z.object({ execution: z.string() }).passthrough()) }),
    async (scope, input) => readStrategies(database, await resolve(scope), input),
  );
}
