import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { isolatedPostgresPlugin, isolatedPostgresUrl as url } from '../../src/index.js';

export const suite = {
  owner: 'database',
  level: 'integration',
  tags: ['postgresql'],
} as const;

async function assertFreshDatabase(database: Client, admin: Client): Promise<string> {
  const {
    rows: [target],
  } = await database.query<{ name: string }>('SELECT current_database() AS name');
  const {
    rows: [source],
  } = await admin.query<{ name: string }>('SELECT current_database() AS name');
  assert(target && source);
  const { name } = target;
  const { name: adminName } = source;
  assert.notEqual(name, adminName);
  const { rows } = await database.query(
    "SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'arcnexus%'",
  );
  assert.deepEqual(rows, []);
  return name;
}

async function databaseExists(admin: Client, name: string): Promise<boolean> {
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  return rowCount === 1;
}

async function exerciseConnections(
  t: TestContext,
  fixture: Context['isolatedPostgres'],
  closed: Set<Client>,
) {
  const { database } = fixture;
  const peer = await fixture.connectPeer();
  const external = new Client({ connectionString: fixture.url });
  await external.connect();
  fixture.beforeDrop(() => external.end());
  for (const client of [database, peer, external]) {
    client.once('end', () => closed.add(client));
  }

  const primaryEnd = t.mock.method(database, 'end');
  const peerEnd = t.mock.method(peer, 'end');
  await database.query('CREATE TABLE fixture_marker (value text NOT NULL)');
  await database.query('INSERT INTO fixture_marker VALUES ($1)', ['visible from another session']);
  for (const client of [peer, external]) {
    const { rows } = await client.query('SELECT value FROM fixture_marker');
    assert.deepEqual(rows, [{ value: 'visible from another session' }]);
  }
  return { clients: [database, peer, external], primaryEnd, peerEnd };
}

test(
  'Cordis fixture allocates an empty PostgreSQL database and closes connections before drop',
  {
    skip: !url,
  },
  async (t) => {
    const admin = new Client({ connectionString: url });
    await admin.connect();
    t.after(() => admin.end());

    const closed = new Set<Client>();
    const observations = new Map<string, Awaited<ReturnType<typeof exerciseConnections>>>();
    await t.test('allocate, connect, and register cleanup', async (scope) => {
      const context = new Context();
      await context.use(isolatedPostgresPlugin(scope));
      const fixture = context.isolatedPostgres;
      const name = await assertFreshDatabase(fixture.database, admin);
      assert(await databaseExists(admin, name));
      observations.set(name, await exerciseConnections(t, fixture, closed));
    });

    for (const [name, { clients, primaryEnd, peerEnd }] of observations) {
      assert.equal(primaryEnd.mock.callCount(), 1);
      assert.equal(peerEnd.mock.callCount(), 1);
      assert.deepEqual(closed, new Set(clients));
      assert.equal(await databaseExists(admin, name), false);
    }
  },
);
