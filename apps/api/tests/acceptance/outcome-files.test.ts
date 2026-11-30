import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { apiPlugin } from '../../src/index.js';
import { append, hostedDatabase, hostedFixture } from '../fixtures/hosted-platform.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

test(
  'execution file reads are bound to recorded project files and opaque review evidence',
  { skip: !hostedDatabase },
  async (t) => {
    const { read, firstGoal, log } = await fileFixture(t);
    const file = (key: string, sequence?: string) =>
      '/file?' + new URLSearchParams({ file: key, ...(sequence && { sequence }) });
    const changed = await read(file(firstGoal));
    assert.equal(changed.status, 200);
    assert.match((await changed.json()).content, /# First goal/);
    assert.notEqual((await read(file('registry.yaml'))).status, 200);
    const view = await read('/agent-response?sequence=3');
    const [entry] = (await view.json()).result.evidence;
    assert.equal(entry.path, 'recorded-check.log');
    assert.ok(!JSON.stringify(entry).includes(log));
    const artifact = await read(file(entry.key, '3'));
    assert.equal(artifact.status, 200);
    assert.deepEqual(await artifact.json(), {
      path: 'recorded-check.log',
      content: 'Repository format passed.\n',
    });
    assert.notEqual((await read(file(log, '3'))).status, 200);
  },
);

async function fileFixture(t: TestContext) {
  const { token, platform, repository, root } = await hostedFixture(t, false, true);
  const headers = { authorization: 'Bearer ' + token };
  const scope = await platform.authenticate(
    new Request('http://arc.test/', { headers }),
    'platform',
  );
  assert.ok(scope);
  const project = await platform.context.catalog.add(scope.principal, { remote: repository });
  await platform.context.use(apiPlugin(platform.authenticate));
  const execution = randomUUID();
  const firstGoal = '.arc/goals/first.md';
  const log = join(root, 'recorded-check.log');
  writeFileSync(log, 'Repository format passed.\n');
  await append(repository, execution, 1, 'started', {
    planningExecution: { revision: project.revision },
    editReceipt: { path: firstGoal },
  });
  await seedReview(repository, execution, log);
  const address = 'http://arc.test/projects/' + project.id + '/plan-executions/' + execution;
  return {
    firstGoal,
    log,
    read: (suffix: string) => platform.context.api(new Request(address + suffix, { headers })),
  };
}

async function seedReview(repository: string, execution: string, log: string) {
  const activation = 'review';
  const verdict = { kind: 'accepted', candidate: 'candidate', criteria: [], evidence: [log] };
  await append(repository, execution, 2, 'review', {
    nativeStarted: { activation, component: 'reviewer', activity: 'assessment' },
    artifact: log,
  });
  const item = { id: 'result', type: 'agent_message', text: JSON.stringify(verdict) };
  await append(repository, execution, 3, 'message', {
    nativeEvent: { activation, event: { type: 'item.completed', item } },
  });
  await append(repository, execution, 4, 'finish', { nativeFinished: { activation }, verdict });
}
