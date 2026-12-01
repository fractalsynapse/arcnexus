import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import {
  githubAppPublication,
  githubAppReadToken,
  githubAppStagingToken,
} from '../../src/index.js';

export const suite = {
  owner: 'collaboration',
  level: 'unit',
  tags: ['github', 'repositories'],
} as const;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const remote = 'https://github.com/example/private-fixture.git';

test('a GitHub App resolves the exact repository installation and mints a Contents read token', async () => {
  const requests: string[] = [];
  const token = await githubAppReadToken(remote, {
    appId: '123',
    privateKey: key,
    request: installedApp(requests),
  });
  assert.deepEqual(requests, [
    'https://api.github.com/repos/example/private-fixture/installation',
    'https://api.github.com/app/installations/456/access_tokens',
  ]);
  assert.equal(token, 'installation-fixture');
});

test('publication credentials stay scoped to the Host repository', async () => {
  const token = githubAppPublication(remote, {
    appId: '123',
    privateKey: key,
    async request(_url, init) {
      if (init?.method === 'GET') return Response.json({ id: 456 });
      const { repositories, permissions } = JSON.parse(String(init?.body));
      assert.deepEqual(repositories, ['private-fixture']);
      assert.equal(permissions.contents, 'write');
      assert.equal(permissions.pull_requests, 'write');
      assert.equal(permissions.issues, 'write');
      return Response.json({ token: 'publication-fixture' });
    },
  });
  assert.equal(await token(remote), 'publication-fixture');
  await assert.rejects(token('https://github.com/example/other.git'), /another repository/);
});

test('one publisher installation mints separately scoped rules and merge tokens', async () => {
  const grants: unknown[] = [];
  const binding = {
    appId: '123',
    privateKey: key,
    request: (async (input, init) => {
      if (init?.method === 'GET') {
        assert.equal(
          String(input),
          'https://api.github.com/repos/example/private-fixture/installation',
        );
        return Response.json({ id: 456, app_id: 123, permissions: { administration: 'write' } });
      }
      assert.equal(String(input), 'https://api.github.com/app/installations/456/access_tokens');
      grants.push(JSON.parse(String(init?.body)));
      return Response.json({ token: 'fixture-' + grants.length }, { status: 201 });
    }) satisfies typeof fetch,
  };
  assert.equal(await githubAppStagingToken(remote, binding, 'rules'), 'fixture-1');
  assert.equal(await githubAppStagingToken(remote, binding, 'merge'), 'fixture-2');
  assert.deepEqual(grants, [
    { repositories: ['private-fixture'], permissions: { administration: 'write' } },
    {
      repositories: ['private-fixture'],
      permissions: { contents: 'write', pull_requests: 'read' },
    },
  ]);
});

test('the staging App names the missing rules permission before minting a token', async () => {
  await assert.rejects(
    githubAppStagingToken(
      remote,
      {
        appId: '123',
        privateKey: key,
        async request(_input, init) {
          assert.equal(init?.method, 'GET');
          return Response.json({ id: 456, app_id: 123, permissions: { contents: 'write' } });
        },
      },
      'rules',
    ),
    /Approve repository Administration read and write/,
  );
});

function installedApp(requests: string[]): typeof fetch {
  return async (input, init) => {
    requests.push(String(input));
    const token = new Headers(init?.headers).get('authorization') ?? '';
    assert.match(token, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.equal(init?.redirect, 'error');
    const [header, claim, signature] = token.slice('Bearer '.length).split('.');
    assert.ok(
      verify(
        'RSA-SHA256',
        Buffer.from(header + '.' + claim),
        publicKey,
        Buffer.from(signature!, 'base64url'),
      ),
    );
    if (requests.length === 1) {
      assert.equal(init?.method, 'GET');
      return Response.json({ id: 456 });
    }
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      repositories: ['private-fixture'],
      permissions: { contents: 'read' },
    });
    return Response.json({ token: 'installation-fixture' }, { status: 201 });
  };
}

test('a missing repository installation fails without minting a token', async () => {
  let calls = 0;
  await assert.rejects(
    githubAppReadToken(remote, {
      appId: '123',
      privateKey: key,
      async request() {
        calls += 1;
        return Response.json({ message: 'Not found' }, { status: 404 });
      },
    }),
    /no access to this repository/,
  );
  assert.equal(calls, 1);
});
