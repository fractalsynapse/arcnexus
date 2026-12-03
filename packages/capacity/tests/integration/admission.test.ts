import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import { admittedProvider, capacityPlugin } from '../../src/index.js';
import { textDigest } from '../../../foundation/src/index.js';

export const suite = { owner: 'capacity', level: 'integration', tags: ['postgresql'] } as const;

const persistence = { skip: !process.env.ARC_TEST_DATABASE_URL };

async function fixture(t: TestContext) {
  const connectionString = process.env.ARC_TEST_DATABASE_URL;
  assert.ok(connectionString, 'An isolated ARC_TEST_DATABASE_URL is required');
  const database = new Client({ connectionString });
  await database.connect();
  t.after(async () => {
    try {
      await database.query('ROLLBACK');
    } finally {
      await database.end();
    }
  });
  const context = new Context();
  await context.use(databaseSetupPlugin(database));
  await context.databaseSetup.migrate();
  await database.query('BEGIN');
  await context.use(capacityPlugin(database));
  return { database, service: context.capacity, operator: randomUUID() };
}

test(
  'durable admission rejects pending, foreign and unknown identities',
  persistence,
  async (t) => {
    const { database, service, operator } = await fixture(t);
    const identity = await service.claim(await service.issue(operator), {
      name: 'Pending fixture',
      platform: 'Linux',
    });
    assert.equal(await admittedProvider(database, operator, identity.id), false);
    assert.equal(await service.connect(identity.id, identity.token), undefined);
    assert.equal((await service.authenticate(identity.id, identity.token))?.state, 'pending');
    await assert.rejects(service.decide('foreign', identity.id, 'admitted'));
    assert.equal(await admittedProvider(database, operator, identity.id), false);
    await service.decide(operator, identity.id, 'admitted');
    assert.equal(await admittedProvider(database, operator, identity.id), true);
    assert.equal(await admittedProvider(database, 'foreign', identity.id), false);
    assert.equal(await admittedProvider(database, operator, randomUUID()), false);
  },
);

test('disconnect preserves admission and revocation refuses later use', persistence, async (t) => {
  const { database, service, operator } = await fixture(t);
  const identity = await service.claim(await service.issue(operator), {
    name: 'Presence fixture',
    platform: 'Linux',
  });
  await service.decide(operator, identity.id, 'admitted');
  const connection = await service.connect(identity.id, identity.token);
  assert.ok(connection);
  assert.equal((await service.list(operator))[0]?.online, true);
  connection.close();
  assert.equal((await service.list(operator))[0]?.online, false);
  assert.equal(await admittedProvider(database, operator, identity.id), true);
  const replacement = await service.connect(identity.id, identity.token);
  assert.ok(replacement);
  await service.decide(operator, identity.id, 'revoked');
  assert.equal(replacement.signal.aborted, true);
  assert.equal(await admittedProvider(database, operator, identity.id), false);
  assert.equal(await service.authenticate(identity.id, identity.token), undefined);
  assert.equal(await service.connect(identity.id, identity.token), undefined);
  await assert.rejects(service.decide(operator, identity.id, 'admitted'));
  assert.equal((await service.list(operator))[0]?.state, 'revoked');
});

test(
  'enrollment stores digests and reuse leaves the original identity intact',
  persistence,
  async (t) => {
    const { database, service, operator } = await fixture(t);
    const code = await service.issue(operator);
    const issued = await database.query(
      'SELECT digest FROM arcnexus_capacity.registration_codes WHERE operator=$1',
      [operator],
    );
    assert.deepEqual(issued.rows, [{ digest: textDigest(code) }]);
    const identity = await service.claim(code, { name: 'Digest fixture', platform: 'Linux' });
    await assert.rejects(service.claim(code, { name: 'Duplicate fixture', platform: 'Other' }));
    const stored = await database.query(
      'SELECT id, name, platform, digest, state FROM arcnexus_capacity.providers WHERE operator=$1',
      [operator],
    );
    assert.deepEqual(stored.rows, [
      {
        id: identity.id,
        name: 'Digest fixture',
        platform: 'Linux',
        digest: textDigest(identity.token),
        state: 'pending',
      },
    ]);
    assert.deepEqual(await service.list('foreign'), []);
  },
);
