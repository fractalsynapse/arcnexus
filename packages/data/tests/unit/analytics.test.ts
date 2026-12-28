import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { dataPlugin } from '../../src/index.js';

export const suite = { owner: 'data', level: 'unit', tags: ['regression'] } as const;

const relations = [
  {
    name: 'activities',
    meaning: 'Attempts',
    fields: [{ name: 'component', type: 'text', meaning: 'Owner' }],
    relationships: [],
  },
];
const denied = [
  'SELECT * FROM secrets',
  "SELECT convert_from(contents,'UTF8') FROM secrets",
  'WITH RECURSIVE x AS (SELECT 1) SELECT * FROM x',
  'WITH a AS (SELECT * FROM b), b AS (SELECT 1) SELECT * FROM a',
  'SELECT * FROM (WITH x AS (SELECT 1) SELECT * FROM x) a JOIN x ON true',
  'WITH x AS (SELECT * FROM activities FOR UPDATE) SELECT * FROM x',
  'WITH x AS (SELECT 1) SELECT 1 UNION SELECT pg_sleep(1)',
  'SELECT 1::pg_catalog.regrole',
  'SELECT 1::numeric(pg_sleep(1))',
  'SELECT * FROM public.activities',
  'SELECT 1; SELECT 2',
  'DELETE FROM activities',
  'SELECT * FROM activities FOR UPDATE',
  'SELECT pg_sleep(1)',
  'SELECT component::regclass FROM activities',
  'WITH x AS (SELECT * FROM secrets) SELECT * FROM x',
  'WITH x AS (SELECT pg_sleep(1)) SELECT * FROM x',
  'WITH x AS (SELECT 1) SELECT * FROM x; DELETE FROM activities',
  'SELECT component::public.text FROM activities',
  'SELECT * FROM activities ORDER BY component USING OPERATOR(public.<)',
  'WITH x AS (DELETE FROM activities RETURNING *) SELECT * FROM x',
  'SELECT * INTO copy FROM activities',
];
test('DATA-2 authorize analytical reads before calling the scoped database adapter', async () => {
  const context = new Context();
  await context.use(dataPlugin(({ scope }) => scope.project === 'demo'));
  const calls: string[] = [];
  const query = await context.data.analytics(
    { project: 'demo', principal: 'reviewer' },
    relations,
    async (sql) => calls.push(sql),
  );
  await verifyDiscovery(query);
  const exec = 'SELECT component, count(*) FROM activities GROUP BY component';
  await query({ action: 'sql', exec });
  for (const sql of denied) {
    await assert.rejects(query({ action: 'sql', exec: sql }));
  }
  assert.deepEqual(calls, [exec]);
  const empty = await context.data.analytics(
    { project: 'foreign', principal: 'reviewer' },
    relations,
    async () => assert.fail(),
  );
  assert.deepEqual(await empty({ action: 'index' }), { parsers: [], relations: [] });
  await assert.rejects(empty({ action: 'sql', exec: 'SELECT 1' }), /unavailable/);
});

async function verifyDiscovery(query: (input: unknown) => Promise<unknown>) {
  const index = await query({ action: 'index' });
  assert.ok(index && typeof index === 'object' && 'sql' in index);
  const { sql, ...scope } = index;
  assert.deepEqual(scope, {
    parsers: ['sql'],
    relations: [{ ...relations[0], fields: [['component', 'text', 'Owner']] }],
    fieldFormat: ['name', 'type', 'meaning (defaults to name with spaces)'],
  });
  assert.partialDeepStrictEqual(sql, {
    statement: 'SELECT',
    constructs: ['WITH (read-only)', 'OVER, WINDOW', 'CAST, ::'],
    functions: ['count', 'array_agg', 'row_number', 'jsonb_build_object'],
    casts: ['numeric', 'text'],
    exclusions: ['WITH RECURSIVE', 'INTO', 'locking'],
  });
  await assert.rejects(query({ action: 'sql', exec: 'SELECT pg_sleep(1)' }), /pg_sleep.*index/);
}

test('DATA-2 exposes and accepts analytical expressions and scoped read-only CTEs', async () => {
  const context = new Context();
  await context.use(dataPlugin(() => true));
  const query = await context.data.analytics(
    { project: 'demo', principal: 'reader' },
    relations,
    async (sql) => sql,
  );
  for (const exec of [
    'WITH x AS (SELECT component::text FROM activities), y AS (SELECT * FROM x) SELECT array_agg(component) FROM y',
    'SELECT row_number() OVER (ORDER BY component), count(*) FILTER (WHERE component IS NOT NULL) FROM activities GROUP BY component',
    "SELECT date_trunc('day', timestamp '2026-01-01') + interval '1 day', ARRAY[1,2], jsonb_build_object('x',1)",
    'SELECT 1 UNION ALL SELECT 2',
    "SELECT convert_from(contents,'UTF8') FROM activities WHERE text_content",
  ])
    assert.equal(await query({ action: 'sql', exec }), exec);
});
