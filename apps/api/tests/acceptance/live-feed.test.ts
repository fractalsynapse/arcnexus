import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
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

async function distinctLiveGateway(t: TestContext) {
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
  await append(repository, execution, 1, 'Recorded before subscribing');
  await platform.context.use(
    apiPlugin(platform.authenticate, platform.followTimeline, platform.followCommands),
  );
  const get = (path: string) =>
    platform.context.api(new Request('http://arc.test/projects/' + project.id + path, { headers }));
  return { database, execution, get, repository };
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
