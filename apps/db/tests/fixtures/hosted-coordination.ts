import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { Coordination } from '../../../../packages/coordination/src/index.js';
import { databaseSetupPlugin } from '../../src/index.js';

export const url = process.env.ARC_TEST_DATABASE_URL;

export async function connect() {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

export async function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-cutover-'));
  const database = await connect();
  t.after(async () => {
    await database.end();
    rmSync(directory, { recursive: true, force: true });
  });
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  const project = 'https://github.com/example/' + randomUUID() + '.git';
  const sqlite = new Coordination(directory);
  return { directory, database, project, sqlite, setup: context.databaseSetup };
}
