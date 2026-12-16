import assert from 'node:assert/strict';
import { databaseSetupPlugin } from '../../src/index.js';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import {
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../../packages/database/src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

async function reader(t: import('node:test').TestContext) {
  const context = new Context();
  await context.use(isolatedPostgresPlugin(t));
  const { database, url } = context.isolatedPostgres;
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  const { user, password } = await context.databaseSetup.analyst('a', ['activities']);
  const target = new URL(url);
  target.username = user;
  target.password = password;
  const client = new Client({ connectionString: target.href });
  context.isolatedPostgres.beforeDrop(async () => {
    await client.end();
    const cleanup = new Client({ connectionString: url });
    try {
      await cleanup.connect();
      await cleanup.query('DROP OWNED BY ' + user + '; DROP ROLE ' + user);
    } finally {
      await cleanup.end();
    }
  });
  await client.connect();
  return { database, client, context };
}

test(
  'DB-1 analytical identity cannot read another project or write through its view',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { database, client } = await reader(t);
    await database.query(`INSERT INTO arcnexus_coordination.runs (project,id,goal_id,goal,active)
 VALUES ('a',1,'fixture','one',0),('b',1,'fixture','two',0)`);
    await database.query(`INSERT INTO arcnexus_coordination.events(project,id,run,content)
 SELECT project,1,1,json_build_object('nativeStarted',json_build_object('component',goal,'activity','testing'))::text
 FROM arcnexus_coordination.runs`);
    const result = await client.query(
      'SELECT component,activity FROM arcnexus_analytics.activities',
    );
    assert.deepEqual(result.rows, [{ component: 'one', activity: 'testing' }]);
    await assert.rejects(client.query("UPDATE arcnexus_analytics.principals SET project='b'"), {
      code: '25006',
    });
    await client.query('SET default_transaction_read_only=off');
    for (const query of [
      'SELECT * FROM arcnexus_coordination.events',
      'SELECT * FROM arcnexus_analytics.observations',
      'DELETE FROM arcnexus_analytics.activities',
      "UPDATE arcnexus_analytics.principals SET project='b'",
    ])
      await assert.rejects(client.query(query), /permission denied|cannot delete/i);
  },
);

test(
  'DATA-1 restricted PostgreSQL discovery and aggregates use the authenticated project',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const { context, client, database } = await reader(t);
    await context.use(dataPlugin(() => true));
    const scope = { project: 'a', principal: 'reviewer' };
    await assert.rejects(
      context.data.postgres({ ...scope, project: 'foreign' }, client),
      /project/,
    );
    await assert.rejects(context.data.postgres(scope, database), /project/);
    const query = await context.data.postgres(scope, client);
    const index = (await query({ action: 'index' })) as { relations: { name: string }[] };
    assert.deepEqual(
      index.relations.map((r) => r.name),
      ['activities'],
    );
    const result = await query({
      action: 'sql',
      exec: 'SELECT count(*) AS attempts FROM activities',
    });
    assert.deepEqual(result, [{ attempts: '0' }]);
    await assert.rejects(
      query({ action: 'sql', exec: 'SELECT * FROM observations' }),
      /unavailable/,
    );
  },
);
