import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { AppServerConnection } from '../../src/app-server.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

test('App Server dispatches only thread-scoped events and separates account events', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const messages: unknown[] = [];
  output.on('data', (chunk) => messages.push(JSON.parse(String(chunk))));
  const connection = new AppServerConnection(input, output);
  const started = connection.initialize();
  input.write('{"id":1,"result":{}}\n');
  await started;
  assert.deepEqual(messages[1], { method: 'initialized' });

  checkDispatch(connection, input, messages);
  input.end();
  output.end();
});

function checkDispatch(connection: AppServerConnection, input: PassThrough, messages: unknown[]) {
  const first: unknown[] = [];
  const second: unknown[] = [];
  const system: string[] = [];
  const unbindFirst = connection.subscribe(
    'first',
    (event) => first.push(event),
    (error) => assert.fail(String(error)),
  );
  const unbindSecond = connection.subscribe(
    'second',
    (event) => second.push(event),
    (error) => assert.fail(String(error)),
  );
  connection.observeSystem((method) => system.push(method));
  input.write(
    '{"method":"item/agentMessage/delta","params":{"threadId":"second","delta":"second only"}}\n',
  );
  input.write('{"method":"account/updated","params":{}}\n');
  input.write('{"id":"provider","method":"account/chatgptAuthTokens/refresh","params":{}}\n');
  assert.equal(first.length, 0);
  assert.equal(second.length, 1);
  assert.deepEqual(system, ['account/updated']);
  assert.deepEqual(messages[2], {
    id: 'provider',
    error: { code: -32601, message: 'Unsupported ArcNexus App Server request' },
  });
  unbindFirst();
  unbindSecond();
}

test('App Server disconnect settles both pending requests and running turns', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const connection = new AppServerConnection(input, output);
  let failure: unknown;
  connection.subscribe(
    'active',
    () => assert.fail('Unexpected thread data'),
    (error) => (failure = error),
  );
  const pending = connection.request('turn/start', { threadId: 'active' });
  const rejected = assert.rejects(pending, /Codex App Server disconnected/);
  input.end();
  await rejected;
  assert.match(String(failure), /Codex App Server disconnected/);
  await assert.rejects(connection.request('account/read', {}), /disconnected/);
  output.end();
});
