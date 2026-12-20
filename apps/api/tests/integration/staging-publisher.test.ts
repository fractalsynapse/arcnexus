import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import {
  gitPublisherSchema,
  type GitStagingDispatch,
  type RepositoryMergeDispatch,
} from '../../../../packages/collaboration/src/index.js';
import {
  gitStagingPublisherApi,
  gitStagingPublisherPlugin,
} from '../../src/git-staging-publisher.js';
import { protectedPublisherPath } from '../../src/staging-publisher.js';

export const suite = { owner: 'api-app', level: 'integration', tags: ['regression'] } as const;

const token = 'fixture-worker-token';
const retained = {
  publication: {
    remote: 'https://github.com/example/target.git',
    target: 'staging',
    reviewedSource: 'a'.repeat(40),
    expectedTarget: 'b'.repeat(40),
    tree: 'c'.repeat(40),
    landing: 'd'.repeat(40),
  },
  review: 'https://github.com/example/target/pull/27',
  receipt: '1ab2c333-4444-4555-8666-777888999000',
  run: 12,
  worker: 'fixture-host',
} satisfies GitStagingDispatch;

function request(input: unknown, secret = token, method = 'POST') {
  return new Request('http://gateway' + protectedPublisherPath, {
    method,
    headers: { Authorization: 'Bearer ' + secret },
    ...(method === 'POST' && { body: JSON.stringify(input) }),
  });
}

test('Git dispatch requires the Host credential and sends only the exact retained intent', async () => {
  const dispatched: RepositoryMergeDispatch[] = [];
  const api = gitStagingPublisherApi(token, async (intent) => {
    dispatched.push(intent);
    assert('landing' in intent.publication);
    return { kind: 'published', commit: intent.publication.landing };
  });
  assert.equal((await api(request(retained, 'operator credential'))).status, 401);
  assert.equal((await api(request(retained, token, 'GET'))).status, 405);
  const invalid = await api(request({ ...retained, ruleset: 17 }));
  assert.deepEqual(await invalid.json(), {
    kind: 'refused',
    reason: 'Invalid protected Git dispatch envelope',
  });
  const result = await api(request(retained));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    kind: 'published',
    commit: retained.publication.landing,
  });
  assert.deepEqual(dispatched, [retained]);
});

test('the authenticated compatibility probe reports the bound codecs without dispatching', async () => {
  const api = gitStagingPublisherApi(
    token,
    () => assert.fail('Probe dispatched a write'),
    retained.publication,
  );
  const probe = { kind: 'publisher-compatibility' };
  assert.equal((await api(request(probe, 'wrong credential'))).status, 401);
  const accepted = await api(request(probe));
  assert.deepEqual(await accepted.json(), {
    ...probe,
    remote: retained.publication.remote,
    target: retained.publication.target,
    schema: gitPublisherSchema(),
    merge: { adapter: 'guarded-git' },
  });
});

test('GitHub publisher mounts without administration or ruleset settings and refuses another ref', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arc-git-publisher-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workerTokenFile = join(root, 'worker');
  const appKeyFile = join(root, 'app');
  const binding = join(root, 'config.json');
  writeFileSync(workerTokenFile, token, { mode: 0o600 });
  writeFileSync(appKeyFile, 'this fixture must never be read', { mode: 0o600 });
  writeFileSync(
    binding,
    JSON.stringify({
      kind: 'github',
      remote: retained.publication.remote,
      target: 'staging',
      publisherApp: 17,
      workerTokenFile,
      appKeyFile,
    }),
  );
  const context = new Context();
  await context.use(gitStagingPublisherPlugin(binding, { control: new Client() }));
  const response = await context.gitStagingPublisherApi!(
    request({
      ...retained,
      publication: { ...retained.publication, target: 'main' },
    }),
  );
  assert.equal((await response.json()).kind, 'refused');
});
