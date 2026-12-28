import { platformMigrations } from '../../../../apps/db/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import type { Client } from 'pg';
import {
  databasePlugin,
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../database/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import { admittedProvider, capacityPlugin, type Capacity } from '../../src/index.js';

export const suite = {
  owner: 'capacity',
  level: 'integration',
  tags: ['postgresql'],
} as const;

const operator = 'operator-a';
const outsider = 'operator-b';
const launcher = { name: 'build launcher', platform: 'linux' };

test(
  'Database setup preserves Capacity enrollment, admission and presence',
  { skip: !isolatedPostgresUrl },
  async (t) => {
    const context = new Context();
    await context.use(isolatedPostgresPlugin(t));
    const { database } = context.isolatedPostgres;
    await context.use(databasePlugin(database, platformMigrations));
    await context.database.apply();
    await context.database.verify();
    await context.use(capacityPlugin(database));

    const peer = await context.isolatedPostgres.connectPeer();
    const competing = new Context();
    await competing.use(capacityPlugin(peer));

    const { capacity } = context;
    const { id, token } = await assertEnrollment(database, capacity, competing.capacity);
    await assertPresence(database, capacity, id, token);
  },
);

async function assertEnrollment(database: Client, capacity: Capacity, competing: Capacity) {
  const code = await capacity.issue(operator);
  const { rows: codes } = await database.query(
    'SELECT digest, operator FROM arcnexus_capacity.registration_codes',
  );
  assert.deepEqual(codes, [{ digest: textDigest(code), operator }]);
  const claims = await Promise.allSettled([
    capacity.claim(code, launcher),
    competing.claim(code, launcher),
  ]);
  const accepted = claims.filter((claim) => claim.status === 'fulfilled');
  const refused = claims.filter((claim) => claim.status === 'rejected');
  assert.equal(accepted.length, 1);
  assert.equal(refused.length, 1);
  assert.match(String(refused[0]?.reason), /Registration code unavailable/);
  await assert.rejects(capacity.claim(code, launcher), {
    message: 'Registration code unavailable',
  });

  const identity = accepted[0]!.value;
  const { id, token } = identity;
  const { rows: stored } = await database.query(
    'SELECT id, operator, digest, state FROM arcnexus_capacity.providers',
  );
  assert.deepEqual(stored, [{ id, operator, digest: textDigest(token), state: 'pending' }]);
  return identity;
}

async function assertPresence(database: Client, capacity: Capacity, id: string, token: string) {
  const pending = { id, ...launcher, state: 'pending' };
  assert.deepEqual(await capacity.authenticate(id, token), pending);
  assert.equal(await capacity.connect(id, token), undefined);
  assert.equal(await admittedProvider(database, operator, id), false);
  assert.deepEqual(await capacity.list(outsider), []);
  await assert.rejects(capacity.decide(outsider, id, 'admitted'), {
    message: 'Provider action unavailable',
  });
  assert.deepEqual(await capacity.list(operator), [{ ...pending, online: false }]);

  const admitted = { ...pending, state: 'admitted' };
  assert.deepEqual(await capacity.decide(operator, id, 'admitted'), admitted);
  const connection = await capacity.connect(id, token);
  assert(connection);
  assert.deepEqual(await capacity.list(operator), [{ ...admitted, online: true }]);
  connection.close();
  assert.deepEqual(await capacity.list(operator), [{ ...admitted, online: false }]);
  assert.equal(await admittedProvider(database, operator, id), true);

  const reconnected = await capacity.connect(id, token);
  assert(reconnected);
  const revoked = { ...admitted, state: 'revoked' };
  assert.deepEqual(await capacity.decide(operator, id, 'revoked'), revoked);
  assert.equal(reconnected.signal.aborted, true);
  assert.deepEqual(await capacity.list(operator), [{ ...revoked, online: false }]);
  assert.equal(await capacity.authenticate(id, token), undefined);
  assert.equal(await capacity.connect(id, token), undefined);
  assert.equal(await admittedProvider(database, operator, id), false);
}
