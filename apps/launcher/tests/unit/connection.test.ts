import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { Context } from 'cordis';
import { launcherPlugin } from '../../src/index.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: [] } as const;

test('the launcher refuses a successful response that is not an assignment stream', async (t) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' }).end('Gateway error page');
  });
  t.after(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const context = new Context();
  await context.use(launcherPlugin);
  const identity = { id: randomUUID(), token: randomUUID() };
  const api = 'http://127.0.0.1:' + address.port;
  await assert.rejects(context.launcher.connect(api, identity), /assignment stream/i);
});
