import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import {
  Coordination,
  Journal,
  WorkflowRequests,
  cutoverSqliteJournal,
} from '../../../../packages/coordination/src/index.js';
import { openPlatform } from '../../../../packages/platform/src/index.js';
import { apiPlugin } from '../../src/index.js';
import {
  append,
  hostedConnection,
  hostedDatabase as url,
  hostedFixture as fixture,
} from '../fixtures/hosted-platform.js';

export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;

test(
  'live command and journal reads remain available when panel reads cannot run',
  { skip: !url },
  async (t) => {
    const { database, get, execution, repository } = await distinctLiveGateway(t);
    const panels = t.mock.method(database, 'query', () => {
      throw new Error('Panel query lane unavailable');
    });
    const events = await get('/executions/' + execution + '/events');
    const reader = events.body!.getReader();
    try {
      assert.equal(events.headers.get('content-type'), 'text/event-stream');
      assert.match(
        new TextDecoder().decode((await reader.read()).value),
        /Recorded before subscribing/,
      );
      const command = await get('/commands/current');
      assert.equal(command.headers.get('content-type'), 'text/event-stream');
      await command.body?.cancel();
      await verifyProjectFeed(get, execution, repository);
      assert.equal(panels.mock.callCount(), 0);
    } finally {
      await reader.cancel();
      panels.mock.restore();
    }
  },
);

async function distinctLiveGateway(t: TestContext, withJournal = true) {
  const { platform: before, database, file, token, repository, directory } = await fixture(t);
  const headers = { authorization: 'Bearer ' + token, accept: 'text/event-stream' };
  const scope = await before.authenticate(new Request('http://arc.test/', { headers }), 'platform');
  assert.ok(scope);
  const projects = [{ directory, remote: repository, hosted: true }];
  writeFileSync(file, JSON.stringify({ operator: scope.principal, projects }));
  const live = {
    control: await hostedConnection(t),
    replay: await hostedConnection(t),
    notifications: await hostedConnection(t),
  };
  const platform = await openPlatform({ database, file, token, live });
  const project = await platform.context.catalog.add(scope.principal, { remote: repository });
  const execution = randomUUID();
  if (withJournal) await append(repository, execution, 1, 'Recorded before subscribing');
  await platform.context.use(
    apiPlugin(platform.authenticate, platform.followTimeline, platform.followCommands),
  );
  const get = (path: string, method = 'GET') =>
    platform.context.api(
      new Request('http://arc.test/projects/' + project.id + path, { headers, method }),
    );
  return { database, directory, execution, get, repository, principal: scope.principal };
}

async function verifyProjectFeed(
  get: (path: string) => Promise<Response>,
  execution: string,
  repository: string,
) {
  const response = await get('/live');
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body!.getReader();
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  try {
    const initial = await next();
    assert.match(initial, /^event: command$/m);
    assert.match(initial, /^event: journal$/m);
    await append(repository, execution, 2, 'Notice after subscribing');
    assert.match(await next(), /^event: journal$/m);
  } finally {
    await reader.cancel();
  }
}

test(
  'a hosted receipt stream and Stop remain isolated from another task in the same project',
  { skip: !url },
  async (t) => {
    const { database, directory, get, repository, principal } = await distinctLiveGateway(t, false);
    await initializeHosted(database, directory, repository);
    const requests = new WorkflowRequests(database);
    const caller = { remote: repository, principal };
    const a = randomUUID();
    const b = randomUUID();
    await requests.submit(caller, a, { command: 'task_run', goal: 'First task' }, 'revision');
    await requests.submit(caller, b, { command: 'task_run', goal: 'Second task' }, 'revision');
    const stream = await get('/commands/' + a);
    assert.equal(stream.headers.get('content-type'), 'text/event-stream');
    const reader = stream.body!.getReader();
    try {
      const next = async () => new TextDecoder().decode((await reader.read()).value);
      assert.match(await next(), new RegExp(a));
      assert.equal((await get('/commands/' + b + '/cancel', 'POST')).status, 202);
      assert.equal((await requests.read(caller, a)).state, 'queued');
      assert.equal((await get('/commands/' + a + '/cancel', 'POST')).status, 202);
      const changed = await next();
      assert.match(changed, /"state":"finished"/);
      assert.match(changed, new RegExp(a));
      assert.doesNotMatch(changed, new RegExp(b));
    } finally {
      await reader.cancel();
    }
  },
);

async function initializeHosted(
  database: Parameters<typeof cutoverSqliteJournal>[0],
  directory: string,
  repository: string,
) {
  const native = new Coordination(directory).admit(repository, 'Fixture admission');
  assert(native instanceof Journal);
  native.finish({ kind: 'satisfied' });
  native.close();
  await cutoverSqliteJournal(database, directory, repository);
}
