import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { connectionString } from '../../../../apps/host/tests/fixtures/hosted-workflow.js';
import { admissionFixture, boundary, type Observation } from '../fixtures/admission.js';

export const suite = { owner: 'platform', level: 'integration', tags: ['postgresql'] } as const;

test(
  'trusted exact admission rejects substituted and stale authority',
  { skip: !connectionString },
  async (t) => {
    const f = await admissionFixture(t);
    const api = boundary(f.platform);
    const observation = await api.resolveAdmission(f.request(), f.identity);
    assert.deepEqual(observation, f.identity);
    assert.equal(await api.validateAdmission(f.request(), f.identity), true);
    await substitutions(f, api);
    await assignmentChanges(f, api);
    assert.equal(await api.resolveAdmission(f.request('wrong'), f.identity), undefined);
    assert.equal(await api.validateAdmission(f.request('wrong'), f.identity), false);
    const before = await f.requests.read(f.caller, f.identity.receipt);
    assert.equal(before.state, 'queued');
    assert.equal(before.runtime, null);
    await configurationChanges(f);
    await f.capacity.decide(f.identity.operator, f.identity.provider, 'revoked');
    assert.equal(await api.validateAdmission(f.request(), f.identity), false);
    assert.equal(await api.resolveAdmission(f.request(), f.identity), undefined);
    assert.deepEqual(await f.requests.read(f.caller, f.identity.receipt), before);
  },
);

type Fixture = Awaited<ReturnType<typeof admissionFixture>>;
type Boundary = ReturnType<typeof boundary>;

async function substitutions(f: Fixture, api: Boundary) {
  const original = f.identity;
  const variants: Observation[] = [
    { ...original, operator: randomUUID() },
    { ...original, project: randomUUID() },
    { ...original, provider: randomUUID() },
    { ...original, receipt: randomUUID() },
    { ...original, remote: 'https://github.com/example/unbound.git' },
    { ...original, revision: 'f'.repeat(40) },
    { ...original, runtime: { ...original.runtime, image: 'sha256:' + 'c'.repeat(64) } },
    { ...original, runtime: { ...original.runtime, base: 'sha256:' + 'd'.repeat(64) } },
  ];
  for (const variant of variants) {
    assert.equal(await api.resolveAdmission(f.request(), variant), undefined);
    assert.equal(await api.validateAdmission(f.request(), variant), false);
  }
}

async function assignmentChanges(f: Fixture, api: Boundary) {
  const id = f.identity.receipt;
  const original = f.assignments.get(id)!;
  for (const changed of [
    { ...original, request: randomUUID() },
    { ...original, revision: 'e'.repeat(40) },
    { ...original, project: randomUUID() },
    { ...original, image: { ...original.image, approvedImage: 'sha256:' + 'c'.repeat(64) } },
    { ...original, image: { ...original.image, base: 'sha256:' + 'd'.repeat(64) } },
  ]) {
    f.assignments.set(id, changed);
    assert.equal(await api.validateAdmission(f.request(), f.identity), false);
  }
  f.assignments.delete(id);
  assert.equal(await api.resolveAdmission(f.request(), f.identity), undefined);
  assert.equal(await api.validateAdmission(f.request(), f.identity), false);
  f.assignments.set(id, original);
  assert.equal(await api.validateAdmission(f.request(), f.identity), true);
}

async function configurationChanges(f: Fixture) {
  const project = f.config.projects[0]!;
  project.hosted = false;
  assert.equal(await boundary(await f.open()).validateAdmission(f.request(), f.identity), false);
  project.hosted = true;
  const provider = project.provider;
  project.provider = randomUUID();
  assert.equal(await boundary(await f.open()).validateAdmission(f.request(), f.identity), false);
  project.provider = provider;
  f.config.operator = randomUUID();
  assert.equal(await boundary(await f.open()).validateAdmission(f.request(), f.identity), false);
  f.config.operator = f.identity.operator;
}
