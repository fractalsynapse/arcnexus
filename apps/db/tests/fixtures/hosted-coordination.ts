import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { Coordination } from '../../../../packages/coordination/src/index.js';
import { databaseSetupPlugin, modelMigrations } from '../../src/index.js';
import { migrate } from '../../src/migrations.js';

export const url = process.env.ARC_TEST_DATABASE_URL;

const databaseClosers = new WeakMap<TestContext, Array<() => void | Promise<void>>>();

export function beforeDatabaseDrop(t: TestContext, close: () => void | Promise<void>) {
  const closers = databaseClosers.get(t);
  if (!closers) throw new Error('Database test fixture is unavailable');
  closers.push(close);
}

export async function connect(fixtureUrl: string) {
  const client = new Client({ connectionString: fixtureUrl });
  await client.connect();
  return Object.assign(client, { fixtureUrl });
}

/** Allocate a database for one test without altering the operator's connected database. */
export async function isolatedDatabase(t: TestContext) {
  if (!url) throw new Error('ARC_TEST_DATABASE_URL must identify a test PostgreSQL service');
  const admin = await connect(url);
  const name = 'arc_db_' + randomUUID().replaceAll('-', '');
  try {
    await admin.query('CREATE DATABASE ' + name);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const target = new URL(url);
  target.pathname = '/' + name;
  const closers: Array<() => void | Promise<void>> = [];
  databaseClosers.set(t, closers);
  t.after(async () => {
    try {
      const results = await Promise.allSettled(closers.map(async (close) => close()));
      await admin.query('DROP DATABASE ' + name);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    } finally {
      await admin.end();
    }
  });
  const database = await connect(target.href);
  closers.push(() => database.end());
  return database;
}

export async function fixture(t: TestContext, beforeMigration?: string) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-cutover-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const database = await isolatedDatabase(t);
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  const stop = beforeMigration
    ? modelMigrations.findIndex(({ id }) => id === beforeMigration)
    : modelMigrations.length;
  if (stop < 0) throw new Error('Unknown upgrade migration: ' + beforeMigration);
  await migrate(database, modelMigrations.slice(0, stop));
  const project = 'https://github.com/example/' + randomUUID() + '.git';
  const sqlite = new Coordination(directory);
  return { directory, database, project, sqlite, setup: context.databaseSetup };
}

async function appliedMigrations(database: Client) {
  const { rows } = await database.query<{ id: string; digest: string }>(
    'SELECT id, digest FROM arcnexus_platform.migrations',
  );
  return new Map(rows.map(({ id, digest }) => [id, digest]));
}

export async function verifyUpgrade(
  database: Client,
  firstMigration: string,
  upgrade: () => Promise<void>,
  readReceipts: () => Promise<unknown>,
) {
  const before = await appliedMigrations(database);
  assert.equal(before.has(firstMigration), false);
  const retained = await readReceipts();
  const expected = new Map(modelMigrations.map(({ id, sql }) => [id, textDigest(sql)]));
  for (const [id, digest] of before) assert.equal(expected.get(id), digest);
  await upgrade();
  assert.deepEqual(await appliedMigrations(database), expected);
  assert.deepEqual(await readReceipts(), retained);
  await upgrade();
  assert.deepEqual(await appliedMigrations(database), expected);
  assert.deepEqual(await readReceipts(), retained);
}
