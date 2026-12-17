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
  'SELECT * FROM public.activities',
  'SELECT 1; SELECT 2',
  'DELETE FROM activities',
  'SELECT * FROM activities FOR UPDATE',
  'SELECT pg_sleep(1)',
  'SELECT component::text FROM activities',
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
  assert.deepEqual(index, {
    parsers: ['sql'],
    relations,
    sql: {
      statement: 'SELECT',
      functions: ['count', 'sum', 'avg', 'min', 'max', 'round', 'lower', 'upper', 'length'],
      exclusions: ['WITH', 'INTO', 'locking', 'casts'],
    },
  });
  await assert.rejects(
    query({ action: 'sql', exec: 'SELECT array_agg(component) FROM activities' }),
    /array_agg.*index/,
  );
}
