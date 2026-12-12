import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import { dataOperation, type DataScope } from '../../../data/src/index.js';

const types = {
  receipt: 'Command receipt, current state, captured revision and landed commit.',
  outcome: 'Latest recorded outcome per execution, including completed and failed runs.',
  check: 'Recorded check results and staging checks.',
  handoff: 'Recorded requests, replies, and escalations.',
  proposal: 'Recorded architecture drafts, improvement proposals, and decisions.',
  activity: 'Recorded model activations, configuration, and completion.',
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

const fields = {
  outcome: ['outcome'],
  check: ['check', 'stagingCheck'],
  handoff: ['projectRequest', 'projectReply', 'escalation'],
  proposal: [
    'architectureProposal',
    'architectureDecision',
    'stewardProposal',
    'stewardDisposition',
  ],
  activity: ['nativeStarted', 'nativeFinished'],
} as const;

const receipts = `
  SELECT id::text AS receipt, ordinal::text AS sequence, execution, revision,
    request->>'command' AS command, state, outcome->>'kind' AS outcome, outcome->>'commit' AS commit
  FROM arcnexus_coordination.workflow_requests
  WHERE project=$1 AND NOT documentation_only
    AND ($2::text IS NULL OR execution=$2)
    AND ($3::bigint IS NULL OR ordinal>$3)
    AND ($4::bigint IS NULL OR ordinal<=$4)
    AND ($5::text IS NULL OR to_tsvector('simple', concat_ws(' ', id, execution, revision, state, request, outcome))
      @@ websearch_to_tsquery('simple', $5))
  ORDER BY ordinal DESC
`;

const observations = `
  WITH matched AS (
    SELECT r.task_id AS execution, e.id, e.recorded_at AS timestamp, field.key, field.value
    FROM arcnexus_coordination.runs r
    JOIN arcnexus_coordination.events e ON e.project=r.project AND e.run=r.id
    CROSS JOIN LATERAL (
      SELECT k AS key, e.content::jsonb->k AS value
      FROM unnest($6::text[]) AS k WHERE e.content::jsonb ? k LIMIT 1
    ) field
    WHERE r.project=$1 AND r.task_id IS NOT NULL
      AND ($2::text IS NULL OR r.task_id=$2)
      AND ($4::bigint IS NULL OR e.id<=$4)
  ), ranked AS (
    SELECT matched.*, row_number() OVER (PARTITION BY execution ORDER BY id DESC) AS newest
    FROM matched
  )
  SELECT execution, id::text AS sequence, timestamp,
    COALESCE(value->>'kind', value->>'id', value->>'component', value->>'reason',
             value#>>'{proposal,purpose}', key) AS summary
  FROM ranked
  WHERE ($3::bigint IS NULL OR id>$3)
    AND (key<>'outcome' OR newest=1)
    AND ($5::text IS NULL OR to_tsvector('simple', value::text) @@ websearch_to_tsquery('simple', $5))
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

function historyOperations(database: Client, resolve: Resolve) {
  return {
    catalog: dataOperation(
      z.strictObject({}),
      z.strictObject({ types: z.array(z.strictObject({ kind, description: z.string() })) }),
      () => ({ types: kind.options.map((kind) => ({ kind, description: types[kind] })) }),
    ),
    search: dataOperation(
      search,
      z.strictObject({ entries: z.array(z.union([receipt, reference])) }),
      async (scope, input) => searchHistory(database, await resolve(scope), input),
    ),
    observation: dataOperation(
      z.strictObject({ execution: z.string().min(1), sequence }),
      reference.omit({ summary: true }).extend({ observation: z.record(z.string(), z.unknown()) }),
      async (scope, input) => readObservation(database, await resolve(scope), input),
    ),
  };
}

async function searchHistory(
  database: Client,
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
          fields[input.kind],
        ]);
  return { entries: result.rows };
}

async function readObservation(
  database: Client,
  project: string | undefined,
  input: { execution: string; sequence: string },
) {
  const { rows } = await database.query(
    `SELECT r.task_id AS execution, e.id::text AS sequence,
            e.recorded_at AS timestamp, e.content::jsonb AS observation
     FROM arcnexus_coordination.events e
     JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
     WHERE e.project=$1 AND r.task_id=$2 AND e.id=$3`,
    [project, input.execution, input.sequence],
  );
  if (!rows[0]) throw new Error('Project observation is unavailable');
  return rows[0];
}
