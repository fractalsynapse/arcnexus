import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Context } from 'cordis';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import { connect, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import { textDigest } from '../../../foundation/src/index.js';
import { admissionService, type AdmissionService } from '../fixtures/admission.js';

export const suite = { owner: 'capacity', level: 'integration', tags: ['postgresql'] } as const;

test(
  'persisted admission survives disconnect and reopen but revocation invalidates facts',
  { skip: !url },
  async (t) => {
    const database = await connect();
    t.after(() => database.end());
    const setup = new Context();
    await setup.use(databaseSetupPlugin(database));
    await setup.databaseSetup.migrate();
    const service = await admissionService(database);
    const operator = randomUUID();
    const foreign = randomUUID();
    t.after(() =>
      database.query('DELETE FROM arcnexus_capacity.providers WHERE operator = $1', [operator]),
    );
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = await admissionService(peer);
    const identity = await enroll(service, database, operator, reopened);
    await pending(service, operator, foreign, identity);
    await service.decide(operator, identity.id, 'admitted');
    await admitted(service, operator, foreign, identity);
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = await admissionService(peer);
    await invalidated(service, reopened, operator, identity);
  },
);

async function enroll(
  service: AdmissionService,
  database: Awaited<ReturnType<typeof connect>>,
  operator: string,
) {
  const code = await service.issue(operator);
  const stored = await database.query(
    'SELECT digest FROM arcnexus_capacity.registration_codes WHERE operator = $1',
    [operator],
  );
  assert.deepEqual(stored.rows, [{ digest: textDigest(code) }]);
  const info = { name: 'Provider A', platform: 'runtime A' };
  const claims = await Promise.allSettled([service.claim(code, info), service.claim(code, info)]);
  const successes = claims.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  assert.equal(successes.length, 1);
  assert.equal(claims.filter((result) => result.status === 'rejected').length, 1);
  const identity = successes[0]!;
  const providers = await database.query(
    'SELECT id, digest, state FROM arcnexus_capacity.providers WHERE operator = $1',
    [operator],
  );
  assert.deepEqual(providers.rows, [
    { id: identity.id, digest: textDigest(identity.token), state: 'pending' },
  ]);
  await assert.rejects(service.claim(code, info), /unavailable/);
  return identity;
}

async function pending(
  service: AdmissionService,
  operator: string,
  foreign: string,
  identity: { id: string; token: string },
) {
  assert.deepEqual(await service.authenticate(identity.id, identity.token), {
    id: identity.id,
    name: 'Provider A',
    platform: 'runtime A',
    state: 'pending',
  });
  assert.equal(await service.connect(identity.id, identity.token), undefined);
  assert.equal(await service.resolveAdmission(operator, identity.id), undefined);
  assert.equal(await service.validateAdmission({ operator, provider: identity.id }), false);
  await assert.rejects(service.decide(foreign, identity.id, 'admitted'), /unavailable/);
  assert.deepEqual(await service.list(foreign), []);
  assert.deepEqual(await service.list(operator), [
    {
      id: identity.id,
      name: 'Provider A',
      platform: 'runtime A',
      state: 'pending',
      online: false,
    },
  ]);
}

async function admitted(
  service: AdmissionService,
  operator: string,
  foreign: string,
  identity: { id: string; token: string },
) {
  const admission = { operator, provider: identity.id };
  // Exact shape rejects secret digests, tokens, connectivity and execution authority.
  assert.deepEqual(await service.resolveAdmission(operator, identity.id), admission);
  assert.equal(await service.validateAdmission(admission), true);
  assert.equal(await service.resolveAdmission(foreign, identity.id), undefined);
  assert.equal(await service.validateAdmission({ ...admission, operator: foreign }), false);
  assert.equal(await service.resolveAdmission(operator, randomUUID()), undefined);
  assert.equal(await service.validateAdmission({ operator, provider: randomUUID() }), false);
  const connection = await service.connect(identity.id, identity.token);
  assert.ok(connection);
  assert.equal((await service.list(operator))[0]?.online, true);
  connection.close();
  assert.equal(connection.signal.aborted, true);
  assert.equal((await service.list(operator))[0]?.online, false);
  assert.deepEqual(await service.resolveAdmission(operator, identity.id), admission);
  assert.equal(await service.validateAdmission(admission), true);
}

async function invalidated(
  original: AdmissionService,
  reopened: AdmissionService,
  operator: string,
  identity: { id: string; token: string },
) {
  const retained = { operator, provider: identity.id };
  assert.deepEqual(await reopened.resolveAdmission(operator, identity.id), retained);
  assert.equal((await reopened.list(operator))[0]?.online, false);
  const connection = await original.connect(identity.id, identity.token);
  assert.ok(connection);
  await original.decide(operator, identity.id, 'revoked');
  assert.equal(connection.signal.aborted, true);
  assert.equal(await reopened.resolveAdmission(operator, identity.id), undefined);
  assert.equal(await reopened.validateAdmission(retained), false);
  assert.equal(await reopened.authenticate(identity.id, identity.token), undefined);
  assert.equal(await reopened.connect(identity.id, identity.token), undefined);
  await assert.rejects(reopened.decide(operator, identity.id, 'admitted'), /unavailable/);
  assert.deepEqual(await reopened.list(operator), [
    {
      id: identity.id,
      name: 'Provider A',
      platform: 'runtime A',
      state: 'revoked',
      online: false,
    },
  ]);
}
