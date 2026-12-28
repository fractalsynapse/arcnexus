import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { servicePlugin, type Operation } from '../../src/index.js';

export const suite = { owner: 'service', level: 'unit', tags: ['regression'] } as const;

test('SVC-1 only captured service verbs and exact diagnostic vectors reach the provider', async () => {
  const ctx = new Context();
  await ctx.use(servicePlugin);
  const observations: Operation[] = [];
  const grant = { backend: ['node --version'], db: [] };
  const call = ctx.service.bind(grant, async (request) => observations.push(request));
  grant.backend.push('node eval');
  await refused(call);
  assert.equal(observations.length, 0);
  const discovery = await call({ action: 'index' });
  assert.deepEqual(Reflect.get(Object(discovery), 'services'), {
    backend: ['node --version'],
    db: [],
  });
  await permitted(call);
  assert.deepEqual(observations, [
    { action: 'ps', services: ['backend', 'db'] },
    { action: 'logs', services: ['db'] },
    { action: 'health', services: ['backend'] },
    { action: 'endpoint', services: ['db'] },
    { action: 'exec', service: 'backend', executable: 'node', args: ['--version'] },
    { action: 'restart', service: 'backend' },
    { action: 'rebuild', service: 'db' },
  ]);
});

test('SVC-1 unbound provider and empty authority both leave Docker unavailable', async () => {
  const ctx = new Context();
  await ctx.use(servicePlugin);
  for (const call of [
    ctx.service.bind({ db: [] }),
    ctx.service.bind({}, async () => assert.fail()),
  ]) {
    assert.deepEqual(await call({ action: 'index' }), { parsers: [], services: {} });
    await assert.rejects(call({ action: 'docker', exec: 'ps' }), /unavailable/);
  }
});

type Endpoint = ReturnType<Context['service']['bind']>;
async function refused(call: Endpoint) {
  for (const exec of [
    'exec backend node eval',
    'exec backend node --version extra',
    '--project-name x ps',
    'logs --all',
    'ps another',
    'logs db;',
    'restart db foo',
    'logs __proto__',
    'restart ../db',
    'endpoint other',
    'exec db node --version',
    'rebuild',
    'up',
    'exec backend node\n--version',
  ])
    await assert.rejects(call({ action: 'docker', exec }));
  await assert.rejects(call({ action: 'docker', exec: 'ps', project: 'wrong' }));
  await assert.rejects(call({ action: 'index', exec: 'ps' }));
}
async function permitted(call: Endpoint) {
  for (const exec of [
    'ps',
    'logs db',
    'health backend',
    'endpoint db',
    'exec backend node --version',
    'restart backend',
    'rebuild db',
  ])
    await call({ action: 'docker', exec });
}

test('SVC-2 observers see readiness, endpoints and logs without inheriting lifecycle or exec authority', async () => {
  const ctx = new Context();
  await ctx.use(servicePlugin);
  const calls: Operation[] = [];
  const call = ctx.service.bind({ catalog: null }, async (request) => calls.push(request));
  const discovery = await call({ action: 'index' });
  assert.deepEqual(Reflect.get(Object(discovery), 'operations'), [
    'ps [service]',
    'logs [service]',
    'health [service]',
    'endpoint [service]',
  ]);
  for (const exec of ['ps', 'logs catalog', 'health', 'endpoint catalog'])
    await call({ action: 'docker', exec });
  for (const exec of [
    'restart catalog',
    'rebuild catalog',
    'exec catalog node --version',
    'ps other',
  ])
    await assert.rejects(call({ action: 'docker', exec }));
  assert.equal(calls.length, 4);
});
