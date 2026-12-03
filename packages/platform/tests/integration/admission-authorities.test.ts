import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { connectionString } from '../../../../apps/host/tests/fixtures/hosted-workflow.js';
import { admissionFixture, boundary } from '../fixtures/admission.js';

export const suite = { owner: 'platform', level: 'integration', tags: ['postgresql'] } as const;

test(
  'same-revision receipts and persisted runtime retain exact authority',
  { skip: !connectionString },
  async (t) => {
    const f = await admissionFixture(t);
    const api = boundary(f.platform);
    await f.requests.cancel(f.caller, f.identity.receipt);
    const second = await f.requests.submit(
      f.caller,
      randomUUID(),
      { command: 'task_run', goal: 'Second distinct goal' },
      f.revision,
    );
    const original = f.assignments.get(f.identity.receipt)!;
    const next = { ...f.identity, receipt: second.id };
    assert.equal(await api.resolveAdmission(f.request(), next), undefined);
    f.assignments.set(second.id, { ...original, request: second.id });
    assert.deepEqual(await api.resolveAdmission(f.request(), next), next);
    assert.equal(await api.validateAdmission(f.request(), f.identity), false);
    await persistedRuntime(f, api, next);

  },
);

test(
  'provider pool, foreign Catalog scope and retired selection cannot grant admission',
  { skip: !connectionString },
  async (t) => {
    const f = await admissionFixture(t);
    const api = boundary(f.platform);
    const foreign = randomUUID();
    const project = await f.platform.context.catalog.add(foreign, { remote: f.remote });
    assert.equal(
      await api.resolveAdmission(f.request(), {
        ...f.identity,
        operator: foreign,
        project: project.id,
      }),
      undefined,
    );
    await pendingProvider(f, api);
    const other = await f.capacity.claim(await f.capacity.issue(foreign), {
      name: 'Foreign',
      platform: 'foreign-runtime',
    });
    await f.capacity.decide(foreign, other.id, 'admitted');
    f.config.projects[0]!.provider = other.id;
    assert.equal(
      await boundary(await f.open()).resolveAdmission(f.request(), {
        ...f.identity,
        provider: other.id,
      }),
      undefined,
    );
    await f.platform.context.catalog.remove(f.identity.operator, f.identity.project);
    assert.equal(await api.validateAdmission(f.request(), f.identity), false);
  },
);

test(
  'catalog refresh preserves the exact authorized receipt pin',
  { skip: !connectionString },
  async (t) => {
    const f = await admissionFixture(t);
    const api = boundary(f.platform);
    assert.deepEqual(await api.resolveAdmission(f.request(), f.identity), f.identity);
    advance(f);
    const selected = await f.platform.context.catalog.refresh(
      f.identity.operator,
      f.identity.project,
      f.revision,
    );
    assert.notEqual(selected.revision, f.revision);
    assert.deepEqual(await api.resolveAdmission(f.request(), f.identity), f.identity);
    assert.equal(await api.validateAdmission(f.request(), f.identity), true);
    assert.equal(
      await api.resolveAdmission(f.request(), { ...f.identity, revision: selected.revision }),
      undefined,
    );
  },
);

type Fixture = Awaited<ReturnType<typeof admissionFixture>>;
type Boundary = ReturnType<typeof boundary>;

async function persistedRuntime(f: Fixture, api: Boundary, next: Fixture['identity']) {
  const original = f.assignments.get(next.receipt)!;
    const owner = {
      remote: f.remote,
      revision: f.revision,
      request: next.receipt,
      worker: 'fixture-owner',
      runtime: next.runtime,
    };
    assert.ok(await f.requests.claim(owner));
    assert.deepEqual(await api.resolveAdmission(f.request(), next), next);
    f.assignments.set(next.receipt, {
      ...original,
      request: next.receipt,
      image: { ...original.image, base: 'sha256:' + 'd'.repeat(64) },
    });
    const forged = { ...next, runtime: { ...next.runtime, base: 'sha256:' + 'd'.repeat(64) } };
    assert.equal(await api.resolveAdmission(f.request(), forged), undefined);
    assert.equal(await api.validateAdmission(f.request(), forged), false);
}

async function pendingProvider(f: Fixture, api: Boundary) {
    const pending = await f.capacity.claim(await f.capacity.issue(f.identity.operator), {
      name: 'Pending',
      platform: 'different-runtime',
    });
    f.config.projects[0]!.provider = pending.id;
    assert.equal(
      await boundary(await f.open()).resolveAdmission(f.request(), {
        ...f.identity,
        provider: pending.id,
      }),
      undefined,
    );
    await f.capacity.decide(f.identity.operator, pending.id, 'admitted');
    assert.equal(
      await api.resolveAdmission(f.request(), { ...f.identity, provider: pending.id }),
      undefined,
    );
}

function advance(f: Fixture) {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'Advance selected revision',
      ],
      { cwd: f.project.root },
    );
}
