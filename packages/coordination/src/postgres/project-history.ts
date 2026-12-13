import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import { comparableAssessmentSelection, measuredAssessment } from '../assessment-comparison.js';
import { componentSurvey, surveySelection } from '../component-survey.js';
import { readStoredArtifact, type HistoryDatabase } from './artifacts.js';
import { readComparableAssessment } from './assessment-comparison.js';
import { readComponentSurvey } from './component-survey.js';
import { executionJournal, projectJournals } from './retired-discovery.js';
import {
  findingsSelection,
  projectFindingsResult,
  readProjectFindings,
} from './project-findings.js';

const types = {
  receipt: 'Command receipt, current state, captured revision and landed commit.',
  outcome: 'Latest recorded outcome per execution, including completed and failed runs.',
  check: 'Recorded check results and staging checks.',
  handoff: 'Recorded requests, replies, and escalations.',
  proposal: 'Recorded architecture drafts, improvement proposals, and decisions.',
  activity: 'Recorded model activations, configuration, and completion.',
  artifact: 'Stored evidence discoverable by name and readable by execution and sequence.',
  reflection: 'Pending, failed, or completed Reflection observations.',
} as const;

const kind = z.enum(Object.keys(types) as (keyof typeof types)[]);
const sequence = z.string().regex(/^[1-9][0-9]*$/);
const search = z.strictObject({
  kind,
  query: z.string().trim().min(1).optional(),
  execution: z.string().min(1).optional(),
  after: sequence.optional(),
  through: sequence.optional(),
});
const observationSelection = z.strictObject({ execution: z.string().min(1), sequence });
const artifactSelection = observationSelection.extend({
  offset: z.string().regex(/^\d+$/).optional(),
  length: z.string().regex(/^\d+$/).optional(),
  encoding: z.enum(['utf8', 'base64']).optional(),
});
const selections = {
  search,
  findings: findingsSelection,
  survey: surveySelection,
  'comparable-assessment': comparableAssessmentSelection,
  observation: observationSelection,
  artifact: artifactSelection,
};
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

const observationRecord = reference
  .omit({ summary: true })
  .extend({ observation: z.record(z.string(), z.unknown()) });

const fields = {
  outcome: ['outcome'],
  check: ['check', 'stagingCheck'],
  handoff: ['projectRequest', 'projectReply', 'escalation'],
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

const observations = `
  WITH matched AS (
    SELECT r.project AS journal, r.task_id AS execution, e.id, e.recorded_at AS timestamp, field.key, field.value
    FROM arcnexus_coordination.runs r
    JOIN arcnexus_coordination.events e ON e.project=r.project AND e.run=r.id
    CROSS JOIN LATERAL (
      SELECT k AS key, e.content::jsonb->k AS value
      FROM jsonb_array_elements_text($6::jsonb) AS k WHERE e.content::jsonb ? k LIMIT 1
    ) field
    WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL
      AND ($2::text IS NULL OR r.task_id=$2)
      AND ($4::bigint IS NULL OR e.id<=$4)
      AND (field.key<>'artifact' OR EXISTS (
        SELECT 1 FROM arcnexus_coordination.artifacts a
        WHERE a.project=$1 AND a.execution=r.task_id AND a.reference=field.value#>>'{}'
      ))
  ), ranked AS (
    SELECT matched.*, row_number() OVER (
      PARTITION BY execution ORDER BY (journal=$1) DESC, id DESC
    ) AS newest
    FROM matched
  )
  SELECT execution, id::text AS sequence, timestamp,
    COALESCE(value->>'kind', value->>'id', value->>'component', value->>'reason',
             value#>>'{proposal,purpose}',
             CASE WHEN key='artifact' THEN regexp_replace(value#>>'{}', '^.*/', '') END, key) AS summary
  FROM ranked
  WHERE ($3::bigint IS NULL OR id>$3)
    AND (key<>'outcome' OR newest=1)
    AND ($5::text IS NULL OR to_tsvector('simple', value::text) @@ websearch_to_tsquery('simple', $5)
      OR (key='artifact' AND EXISTS (
        SELECT 1 FROM arcnexus_coordination.artifacts a
        WHERE a.project=$1 AND a.execution=ranked.execution AND a.reference=value#>>'{}'
          AND to_tsvector('simple', CASE WHEN a.text_content THEN convert_from(a.contents,'UTF8') END)
            @@ websearch_to_tsquery('simple', $5)
      )))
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
      z.strictObject({ entries: z.array(z.union([receipt, reference])) }),
      async (scope, input) => searchHistory(database, await resolve(scope), input),
    ),
    findings: dataOperation(findingsSelection, projectFindingsResult, async (scope, input) =>
      readProjectFindings(database, await resolve(scope), input),
    ),
    survey: dataOperation(surveySelection, componentSurvey, async (scope, input) =>
      readComponentSurvey(database, await resolve(scope), input),
    ),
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
      : await database.query<z.output<typeof reference>>(observations, [
          ...values,
          JSON.stringify(fields[input.kind]),
        ]);
  return { entries: result.rows };
}

async function readObservation(
  database: HistoryDatabase,
  project: string | undefined,
  input: { execution: string; sequence: string },
) {
  const { rows } = await database.query<z.output<typeof observationRecord>>(
    `SELECT r.task_id AS execution, e.id::text AS sequence,
            e.recorded_at AS timestamp, e.content::jsonb AS observation
     FROM arcnexus_coordination.events e
     JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
     WHERE e.project=(${executionJournal}) AND r.task_id=$2 AND e.id=$3`,
    [project ?? null, input.execution, input.sequence],
  );
  if (!rows[0]) throw new Error('Project observation is unavailable');
  return rows[0];
}
