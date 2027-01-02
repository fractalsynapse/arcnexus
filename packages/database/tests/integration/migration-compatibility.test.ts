import { platformMigrations } from '../../../../apps/db/src/index.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import type { Client } from 'pg';
import { textDigest } from '../../../foundation/src/index.js';
import * as databaseEntry from '../../src/index.js';
const { bootstrapFingerprint, migrationFingerprints } = databaseEntry;

export const suite = {
  owner: 'database',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

const url = databaseEntry.isolatedPostgresUrl;

async function bind(t: TestContext) {
  const context = new Context();
  await context.use(databaseEntry.isolatedPostgresPlugin(t));
  await context.use(
    databaseEntry.databasePlugin(context.isolatedPostgres.database, platformMigrations),
  );
  return { context, database: context.isolatedPostgres.database, service: context.database };
}

test('fresh apply executes the original SQL in transaction order', { skip: !url }, async (t) => {
  const { database, service } = await bind(t);
  const current = await captureStatements(t, database, () => service.apply());
  assertCapturedBaseline(current, service.migrations);
  await assertLedgerPrefix(database, service.migrations);
});

async function captureStatements(t: TestContext, database: Client, apply: () => Promise<void>) {
  const query = t.mock.method(database, 'query');
  try {
    await apply();
    return query.mock.calls.map(({ arguments: args }) => args);
  } finally {
    query.mock.restore();
  }
}

type Series = Context['database']['migrations'];

function expected(series: Series) {
  const entries = series.map(({ id, sql }) => ({ id, ...fingerprint(sql) }));
  assert.deepEqual(entries.slice(0, migrationFingerprints.length), migrationFingerprints);
  return entries;
}

function assertCapturedBaseline(calls: readonly (readonly unknown[])[], migrations: Series) {
  const [begin, lock, bootstrap, ...seriesAndCommit] = calls;
  assert.deepEqual(begin, ['BEGIN']);
  assert.deepEqual(lock, ["SELECT pg_advisory_xact_lock(hashtext('arcnexus/schema')::bigint)"]);
  assert.deepEqual(fingerprint(bootstrap?.[0]), bootstrapFingerprint);
  assert.deepEqual(seriesAndCommit.at(-1), ['COMMIT']);
  const series = seriesAndCommit.slice(0, -1);
  assert.equal(series.length, migrations.length * 3);
  for (const [index, { id, bytes, digest }] of expected(migrations).entries()) {
    const [lookup, sql, insert] = series.slice(index * 3, index * 3 + 3);
    assert.deepEqual(lookup, [
      'SELECT digest FROM arcnexus_platform.migrations WHERE id = $1',
      [id],
    ]);
    assert.deepEqual(fingerprint(sql?.[0]), { bytes, digest }, id);
    assert.deepEqual(insert, [
      'INSERT INTO arcnexus_platform.migrations (id, digest) VALUES ($1, $2)',
      [id, digest],
    ]);
  }
}

function fingerprint(sql: unknown) {
  assert(typeof sql === 'string');
  return { bytes: Buffer.byteLength(sql, 'utf8'), digest: textDigest(sql) };
}

async function ledger(database: Client) {
  const { rows } = await database.query<{ id: string; digest: string; version: string }>(
    'SELECT id, digest, xmin::text AS version FROM arcnexus_platform.migrations ORDER BY id',
  );
  return rows;
}

async function relation(database: Client, name: string) {
  const { rows } = await database.query<{ name: string | null }>(
    'SELECT to_regclass($1)::text AS name',
    [name],
  );
  return rows[0]?.name;
}

test(
  'verify is read-only and replay retains ledger rows and stored preferences',
  { skip: !url },
  async (t) => {
    const { database, service } = await bind(t);
    await assert.rejects(service.verify(), { code: '42P01' });
    assert.equal(await relation(database, 'arcnexus_platform.migrations'), null);
    await service.apply();
    const before = await ledger(database);
    const retained = { theme: 'dark', display: 'retained before replay' };
    await database.query(
      'INSERT INTO arcnexus_platform.ui_preferences (operator, key, setting) VALUES ($1, $2, $3)',
      ['migration-test', 'appearance', retained],
    );
    await database.query('BEGIN READ ONLY');
    try {
      await service.verify();
    } finally {
      await database.query('ROLLBACK');
    }
    await service.apply();
    assert.deepEqual(await ledger(database), before);
    const { rows } = await database.query('SELECT * FROM arcnexus_platform.ui_preferences');
    assert.deepEqual(rows, [{ operator: 'migration-test', key: 'appearance', setting: retained }]);
  },
);

test(
  'a later digest mismatch refuses readiness and rolls back earlier pending SQL and ledger inserts',
  { skip: !url },
  async (t) => {
    const { database, service } = await bind(t);
    await service.apply();
    const late = migrationFingerprints.at(-1)!.id;
    await database.query('UPDATE arcnexus_platform.migrations SET digest = $1 WHERE id = $2', [
      textDigest('incompatible applied SQL'),
      late,
    ]);
    await assert.rejects(service.verify(), { message: 'Platform migration unavailable: ' + late });
    await database.query('DROP TABLE arcnexus_platform.ui_preferences');
    await database.query('DELETE FROM arcnexus_platform.migrations WHERE id = $1', [
      'ui/preferences',
    ]);
    const before = await ledger(database);
    const query = t.mock.method(database, 'query');
    await assert.rejects(service.apply(), {
      message: 'Previously applied migration changed: ' + late,
    });
    const insert = query.mock.calls.find(
      ({ arguments: [sql, parameters] }) =>
        typeof sql === 'string' &&
        sql.startsWith('INSERT INTO arcnexus_platform.migrations') &&
        Array.isArray(parameters) &&
        parameters[0] === 'ui/preferences',
    );
    assert(await insert?.result, 'earlier pending migration must reach its ledger insert');
    assert.deepEqual(await ledger(database), before);
    assert.equal(await relation(database, 'arcnexus_platform.ui_preferences'), null);
  },
);

const hostedParallel = 'coordination/hosted-independent-tasks';
const nativeReceipt = 'coordination/native-merge-receipt';

async function bindFixture(t: TestContext) {
  const { context, database, service } = await bind(t);
  await context.use(databaseEntry.databaseMigrationFixturePlugin(database));
  return { database, fixture: context.databaseMigrationFixture, production: service };
}

async function assertLedgerPrefix(database: Client, migrations: Series, before?: string) {
  const manifest = expected(migrations);
  const end =
    before === undefined ? manifest.length : manifest.findIndex(({ id }) => id === before);
  assert(end >= 0);
  assert.deepEqual(
    new Map((await ledger(database)).map(({ id, digest }) => [id, digest])),
    new Map(manifest.slice(0, end).map(({ id, digest }) => [id, digest])),
  );
}

async function nativeDispatchType(database: Client) {
  const { rows } = await database.query<{ data_type: string }>(
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'arcnexus_coordination' AND table_name = 'pending_staging'
       AND column_name = 'native_dispatch'`,
  );
  return rows[0]?.data_type;
}

test(
  'the hosted parallel prefix stops before the first missing migration',
  { skip: !url },
  async (t) => {
    const { database, fixture, production } = await bindFixture(t);
    await fixture.applyBefore(hostedParallel);
    await assertLedgerPrefix(database, fixture.migrations, hostedParallel);
    await assert.rejects(production.verify(), {
      message: 'Platform migration unavailable: ' + hostedParallel,
    });
    await production.apply();
    await production.verify();
    await assertLedgerPrefix(database, fixture.migrations);
  },
);

test(
  'the native receipt fixture registers the canonical entry on its predecessor',
  { skip: !url },
  async (t) => {
    const { database, fixture, production } = await bindFixture(t);
    assert.deepEqual(fixture.migrations, production.migrations);
    await fixture.applyBefore(nativeReceipt);
    await assertLedgerPrefix(database, fixture.migrations, nativeReceipt);
    assert.equal(await nativeDispatchType(database), undefined);
    await fixture.apply([fixture.nativeMergeReceiptMigration]);
    assert.equal(await nativeDispatchType(database), 'jsonb');
    await assertLedgerPrefix(database, fixture.migrations, 'coordination/evidence-artifacts');
    await production.apply();
    await assertLedgerPrefix(database, fixture.migrations);
    await production.verify();
  },
);

test(
  'PostgreSQL refuses malformed fixture SQL and rolls back earlier fixture entries',
  { skip: !url },
  async (t) => {
    const { database, fixture } = await bindFixture(t);
    await fixture.applyBefore(nativeReceipt);
    const before = await ledger(database);
    const pending = {
      id: 'fixture/rollback',
      sql: 'CREATE TABLE arcnexus_platform.fixture_rollback ()',
    };
    const malformed = { ...fixture.nativeMergeReceiptMigration, sql: 'SELECT $;' };
    const calls = await captureStatements(t, database, () =>
      assert.rejects(fixture.apply([pending, malformed]), { code: '42601' }),
    );
    const pendingSql = calls.findIndex(([sql]) => sql === pending.sql);
    const malformedSql = calls.findIndex(([sql]) => sql === malformed.sql);
    assert(pendingSql >= 0 && pendingSql < malformedSql, 'pending SQL must run before refusal');
    assert.deepEqual(calls.at(-1), ['ROLLBACK']);
    assert.deepEqual(await ledger(database), before);
    assert.equal(await relation(database, 'arcnexus_platform.fixture_rollback'), null);
    assert.equal(await nativeDispatchType(database), undefined);
  },
);

test(
  'scoped history joins can seek outcomes, turns, checks and conversations without parsing the entire journal',
  { skip: !url },
  async (t) => {
    const { database, service } = await bind(t);
    await service.apply();
    await database.query('SET enable_seqscan = off');
    const { rows } = await database.query<{ 'QUERY PLAN': string }>(`
    EXPLAIN SELECT a.sequence, c.model, t.output_tokens, v.status,
      (SELECT max(o.sequence) FROM arcnexus_analytics.observations o
       WHERE o.run=a.run AND o.outcome_kind IS NOT NULL)
    FROM arcnexus_analytics.activities a
    JOIN arcnexus_analytics.conversations c USING (run, activation)
    LEFT JOIN arcnexus_analytics.turn_usage t USING (run, activation)
    LEFT JOIN arcnexus_analytics.verification v USING (run)`);
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    for (const index of ['journal_outcomes', 'journal_turns', 'journal_checks', 'activity_starts'])
      assert.ok(plan.includes(index), 'Missing indexed history path: ' + index);
  },
);

test(
  'host artifact membership can seek an exact path without reading every journal record',
  { skip: !url },
  async (t) => {
    const { database, service } = await bind(t);
    await service.apply();
    await database.query('SET enable_seqscan = off');
    const { rows } = await database.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT 1 FROM arcnexus_coordination.events
       WHERE arcnexus_coordination.json_extract(content, '$.artifact') = $1 LIMIT 1`,
      ['evidence/exact.log'],
    );
    assert.match(rows.map((row) => row['QUERY PLAN']).join('\n'), /Index Cond: .*json_extract/);
  },
);

const invoices = {
  owner: 'invoices',
  entries: [
    {
      id: 'invoices/index',
      sql: 'CREATE INDEX totals ON invoices(total)',
      requires: ['invoices/table'],
    },
    {
      id: 'invoices/table',
      sql: 'CREATE TABLE invoices(total int)',
      requires: ['catalog/projects'],
    },
  ],
};

test(
  'a new domain upgrades a populated store without a Database implementation change',
  { skip: !url },
  async (t) => {
    const { database, service } = await bind(t);
    await service.apply();
    const before = await ledger(database);
    const upgraded = new Context();
    await upgraded.use(databaseEntry.databasePlugin(database, [...platformMigrations, invoices]));
    await upgraded.database.apply();
    await upgraded.database.verify();
    assert.equal(await relation(database, 'totals'), 'totals');
    await database.query('INSERT INTO invoices VALUES (123)');
    await upgraded.database.apply();
    assert.deepEqual((await database.query('SELECT * FROM invoices')).rows, [{ total: 123 }]);
    assert.deepEqual(
      (await ledger(database)).filter((row) => !row.id.startsWith('invoices/')),
      before,
    );
  },
);
