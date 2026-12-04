import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import type { Client } from 'pg';
import { requiredCheckMigration } from '../../../../packages/coordination/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { databaseSetupPlugin, verifyPlatformDatabase } from '../../src/index.js';

export const suite = { owner: 'db-app', level: 'integration', tags: ['regression'] } as const;

/** Simulates only the migration ledger protocol, without executing PostgreSQL SQL. */
class MigrationLedger {
  readonly applied = new Map<string, string>();
  readonly statements: string[] = [];

  /** Retains setup statements and answers the real migration runner's ledger queries. */
  async query(sql: string, values: string[] = []) {
    this.statements.push(sql);
    if (sql === 'SELECT id, digest FROM arcnexus_platform.migrations')
      return { rows: [...this.applied].map(([id, digest]) => ({ id, digest })) };
    if (sql.startsWith('SELECT digest FROM arcnexus_platform.migrations')) {
      const digest = this.applied.get(values[0]!);
      return { rows: digest ? [{ digest }] : [] };
    }
    if (sql.startsWith('INSERT INTO arcnexus_platform.migrations'))
      this.applied.set(values[0]!, values[1]!);
    return { rows: [] };
  }
}

async function installed() {
  const ledger = new MigrationLedger();
  const database = ledger as unknown as Client;
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  return { ledger, database, setup: context.databaseSetup };
}

test('public Cordis setup registers the canonical required-check SQL and recognizes repeats', async () => {
  const { ledger, database, setup } = await installed();
  assert.equal(
    ledger.applied.get(requiredCheckMigration.id),
    textDigest(requiredCheckMigration.sql),
  );
  assert.equal(ledger.statements.filter((sql) => sql === requiredCheckMigration.sql).length, 1);
  const before = [...ledger.applied];
  await verifyPlatformDatabase(database);
  await setup.migrate();
  assert.deepEqual([...ledger.applied], before);
  assert.equal(ledger.statements.filter((sql) => sql === requiredCheckMigration.sql).length, 1);
});

test('runtime readiness refuses the missing contribution without applying setup SQL', async () => {
  const { ledger, database } = await installed();
  ledger.applied.delete(requiredCheckMigration.id);
  const before = [...ledger.applied];
  await assert.rejects(verifyPlatformDatabase(database), {
    message: 'Platform migration unavailable: ' + requiredCheckMigration.id,
  });
  assert.deepEqual([...ledger.applied], before);
});

test('setup and readiness refuse an altered required-check identity without rewriting it', async () => {
  const { ledger, database, setup } = await installed();
  ledger.applied.set(requiredCheckMigration.id, 'altered-digest');
  const before = [...ledger.applied];
  await assert.rejects(setup.migrate(), {
    message: 'Previously applied migration changed: ' + requiredCheckMigration.id,
  });
  await assert.rejects(verifyPlatformDatabase(database), {
    message: 'Platform migration unavailable: ' + requiredCheckMigration.id,
  });
  assert.deepEqual([...ledger.applied], before);
});
