import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import {
  collaborationRecordText,
  githubAppPublication,
  githubAppReadToken,
  githubAppContentsWriteToken,
  type RenderedRecord,
} from '../../src/index.js';
import { ProviderResults } from '../fixtures/provider-results.js';

export const suite = {
  owner: 'collaboration',
  level: 'unit',
  tags: ['github', 'repositories'],
} as const;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const remote = 'https://github.com/example/private-fixture.git';
const progress: RenderedRecord<'comment'> = {
  kind: 'comment',
  key: 'retained identity',
  event: 'verified',
  template: 'captured',
  fields: {},
  text: 'Verification passed.',
};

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

test('a bound App ignores a human copy and reconciles its own comment after a lost acknowledgment', async (t) => {
  const app = 123;
  const body = collaborationRecordText(progress);
  const entries = [
    { body, app: null, actor: 'human' },
    { body, app, actor: 'human' },
    { body, app: 789, actor: 'arc-fixture[bot]' },
  ];
  const { provider } = new ProviderResults(
    t,
    (args) => {
      assert.equal(args[1], 'repos/example/private-fixture/issues/1/comments');
      if (!args.includes('POST')) return JSON.stringify(entries);
      entries.push({ body: args.at(-1)!.slice('body='.length), app, actor: 'arc-fixture[bot]' });
      throw new Error('Lost acknowledgment');
    },
    remote,
    fixturePublication(app),
  );
  await assert.rejects(provider.workComment('1', progress), /Lost acknowledgment/);
  await provider.workComment('1', progress);
  assert.equal(
    entries.filter((entry) => entry.app === app && entry.actor === 'arc-fixture[bot]').length,
    1,
  );
});

/** Supply a real installation binding while keeping provider I/O local to the fixture. */
function fixturePublication(app: number) {
  return githubAppPublication(remote, {
    appId: String(app),
    privateKey: key,
    async request(_url, init) {
      return init?.method === 'GET'
        ? Response.json({ id: 456, app_id: app, app_slug: 'arc-fixture' })
        : Response.json({ token: 'publication-fixture' });
    },
  });
}

test('the staging publisher requests only Contents write for its exact repository', async () => {
  const token = await githubAppContentsWriteToken(remote, {
    appId: '123',
    privateKey: key,
    async request(input, init) {
      if (init?.method === 'GET') {
        assert.equal(
          String(input),
          'https://api.github.com/repos/example/private-fixture/installation',
        );
        return Response.json({ id: 456, app_id: 123 });
      }
      assert.equal(String(input), 'https://api.github.com/app/installations/456/access_tokens');
      assert.deepEqual(JSON.parse(String(init?.body)), {
        repositories: ['private-fixture'],
        permissions: { contents: 'write' },
      });
      return Response.json({ token: 'staging-fixture' }, { status: 201 });
    },
  });
  assert.equal(token, 'staging-fixture');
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
