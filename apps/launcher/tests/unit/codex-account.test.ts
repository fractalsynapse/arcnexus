import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { AppServerConnection } from '../../../../packages/execution/src/app-server.js';
import { CodexAccount } from '../../src/codex-account.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['regression'] } as const;

const start = {
  id: 2,
  result: {
    type: 'chatgptDeviceCode',
    loginId: 'qualification',
    verificationUrl: 'https://auth.openai.com/codex/device',
    userCode: 'synthetic',
  },
};

const completed = {
  method: 'account/login/completed',
  params: { loginId: 'qualification', success: true },
};

test('device sign-in retains a completion emitted with the matching login response', async () => {
  const { account, close } = fixture((send) => send(start, completed));
  await account.signIn(() => assert.fail('Sign-in was already complete'));
  assert.equal(await account.mode(), 'chatgpt');
  close();
});

test('device sign-in stops waiting after a malformed frame with stdio still open', async () => {
  const state = fixture((send) => send(start));
  await assert.rejects(
    state.account.signIn(() => state.corrupt()),
    /invalid protocol frame/,
  );
  state.close();
});

type Send = (...events: unknown[]) => void;

function fixture(startLogin: (send: Send) => void) {
  const input = new PassThrough();
  const output = new PassThrough();
  const connection = new AppServerConnection(input, output);
  const send: Send = (...events) =>
    input.write(events.map((event) => JSON.stringify(event)).join('\n') + '\n');
  output.on('data', (chunk) => {
    const { id } = JSON.parse(String(chunk)) as { id: number };
    if (id === 2) startLogin(send);
    else send({ id, result: { account: id === 1 ? null : { type: 'chatgpt' } } });
  });
  return {
    account: new CodexAccount(connection),
    corrupt: () => input.write('invalid\n'),
    close: () => {
      input.end();
      output.end();
    },
  };
}
