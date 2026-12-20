import { Context } from 'cordis';
import { Client } from 'pg';
import { databaseSetupPlugin } from '../../src/index.js';
import { isolatedPostgresPlugin } from '../../../../packages/database/src/index.js';
export async function analyticalDatabase(t: import('node:test').TestContext) {
  const context = new Context();
  await context.use(isolatedPostgresPlugin(t));
  const { database } = context.isolatedPostgres;
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  return context;
}

export async function reader(
  t: import('node:test').TestContext,
  relations = ['activities'],
  execution?: string,
) {
  const context = await analyticalDatabase(t);
  const { database, url } = context.isolatedPostgres;
  const { user, password } = await context.databaseSetup.analyst('a', relations, execution);
  const target = new URL(url);
  target.username = user;
  target.password = password;
  const client = new Client({ connectionString: target.href });
  context.isolatedPostgres.beforeDrop(async () => {
    await client.end();
    const cleanup = new Client({ connectionString: url });
    try {
      await cleanup.connect();
      const setup = new Context();
      await setup.use(databaseSetupPlugin(cleanup));
      await setup.databaseSetup.retireAnalyst(user);
    } finally {
      await cleanup.end();
    }
  });
  await client.connect();
  return { database, client, context };
}
