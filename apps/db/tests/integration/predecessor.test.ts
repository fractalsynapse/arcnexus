import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import {
  isolatedPostgresPlugin,
  isolatedPostgresUrl as url,
} from '../../../../packages/database/src/index.js';
import * as setup from '../../src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'predecessor'],
} as const;

test('DB app exposes predecessor setup separately from candidate setup', () => {
  assert.equal(typeof Reflect.get(setup, 'databasePredecessorPlugin'), 'function');
});

test(
  'verified predecessor and candidate preserve one database and its original ledger',
  { skip: !url || !process.env.ARC_TEST_PREDECESSOR },
  async (t) => {
    const context = new Context();
    await context.use(isolatedPostgresPlugin(t));
    const client = context.isolatedPostgres.database;
    await context.use(setup.databasePredecessorPlugin(client));
    const { build, ledger } = context.databasePredecessor;
    assert.deepEqual(build, JSON.parse(process.env.ARC_TEST_PREDECESSOR!));
    assert.ok(ledger.length);
    await assert.rejects(
      async () => new Context().use(setup.databasePredecessorPlugin(client)),
      /empty migration ledger/,
    );
    await client.query(
      'CREATE TEMP TABLE predecessor_probe AS SELECT current_database() AS name, pg_backend_pid() AS session',
    );
    await context.use(setup.databaseSetupPlugin(client));
    for (const phase of ['upgrade', 'replay']) {
      await context.databaseSetup.migrate();
      await setup.verifyPlatformDatabase(client);
      const { rows } = await client.query(
        'SELECT name=current_database() AND session=pg_backend_pid() AS retained FROM predecessor_probe',
      );
      assert.equal(rows[0].retained, true, phase);
      const after = await client.query(
        'SELECT id,digest FROM arcnexus_platform.migrations WHERE id=ANY($1::text[]) ORDER BY id',
        [ledger.map((item) => item.id)],
      );
      assert.deepEqual(after.rows, ledger, phase);
    }
  },
);
