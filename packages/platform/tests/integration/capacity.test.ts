import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { connectionString } from '../../../../apps/host/tests/fixtures/hosted-workflow.js';
import { admissionFixture } from '../fixtures/admission.js';
import { capacityBoundary, type CapacitySelection } from '../fixtures/capacity.js';

export const suite = { owner: 'platform', level: 'integration', tags: ['postgresql'] } as const;

test(
  'capacity discovery precedes assignment and preserves persisted receipts',
  { skip: !connectionString },
  async (t) => {
    const f = await admissionFixture(t);
    f.assignments.clear();
    const api = capacityBoundary(f.platform);
    const { operator, project, remote, provider, revision } = f.identity;
    const selection = { operator, project, remote, provider };
    const before = await f.requests.read(f.caller, f.identity.receipt);
    assert.deepEqual(await api.resolveCapacity(f.request(), selection), {
      ...selection,
      revision,
      hosted: true,
      admitted: true,
    });
    assert.equal(await api.resolveCapacity(f.request('wrong'), selection), undefined);
    await substitutions(f, selection);
    await bindingChanges(f, selection);
    await providerChanges(f, selection);
    assert.deepEqual(await f.requests.read(f.caller, f.identity.receipt), before);
  },
);

type Fixture = Awaited<ReturnType<typeof admissionFixture>>;

async function substitutions(f: Fixture, selection: CapacitySelection) {
  const api = capacityBoundary(f.platform);
  for (const variant of [
    { ...selection, operator: randomUUID() },
    { ...selection, project: randomUUID() },
    { ...selection, remote: 'https://github.com/example/unbound.git' },
    { ...selection, provider: randomUUID() },
  ]) {
    assert.equal(await api.resolveCapacity(f.request(), variant), undefined);
  }
}

async function bindingChanges(f: Fixture, selection: CapacitySelection) {
  const project = f.config.projects[0]!;
  project.hosted = false;
  assert.equal(
    await capacityBoundary(await f.open()).resolveCapacity(f.request(), selection),
    undefined,
  );
  project.hosted = true;
  project.provider = randomUUID();
  assert.equal(
    await capacityBoundary(await f.open()).resolveCapacity(f.request(), selection),
    undefined,
  );
  project.provider = selection.provider;
  f.config.projects.splice(0);
  assert.equal(
    await capacityBoundary(await f.open()).resolveCapacity(f.request(), selection),
    undefined,
  );
  f.config.projects.push(project);
  assert.deepEqual(await capacityBoundary(await f.open()).resolveCapacity(f.request(), selection), {
    ...selection,
    revision: f.identity.revision,
    hosted: true,
    admitted: true,
  });
}

async function providerChanges(f: Fixture, selection: CapacitySelection) {
  const api = capacityBoundary(f.platform);
  const pending = await f.capacity.claim(await f.capacity.issue(selection.operator), {
    name: 'Earlier alphabetical provider',
    platform: 'fixture',
  });
  f.config.projects[0]!.provider = pending.id;
  assert.equal(
    await capacityBoundary(await f.open()).resolveCapacity(f.request(), {
      ...selection,
      provider: pending.id,
    }),
    undefined,
  );
  await f.capacity.decide(selection.operator, pending.id, 'admitted');
  assert.deepEqual(
    await capacityBoundary(await f.open()).resolveCapacity(f.request(), {
      ...selection,
      provider: pending.id,
    }),
    {
      ...selection,
      provider: pending.id,
      revision: f.identity.revision,
      hosted: true,
      admitted: true,
    },
  );
  await f.capacity.decide(selection.operator, selection.provider, 'revoked');
  assert.equal(await api.resolveCapacity(f.request(), selection), undefined);
}
