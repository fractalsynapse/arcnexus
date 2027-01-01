import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
  retireBareBranches,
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

test('bare publisher retires only landed task branches and is idempotent', async (t) => {
  const { bare, git, api } = retirementFixture(t);
  const retire = (branch: string) => api(request({ kind: 'retire-branch', branch }));
  const landed = await retire('7-task');
  assert.deepEqual(await landed.json(), { kind: 'retired', branch: '7-task', absent: false });
  assert.equal(git(bare, 'for-each-ref', '--format=%(objectname)', 'refs/heads/7-task'), '');
  const absent = await retire('7-task');
  assert.deepEqual(await absent.json(), { kind: 'retired', branch: '7-task', absent: true });
  const unmerged = await retire('8-task');
  assert.equal((await unmerged.json()).kind, 'refused');
  assert.notEqual(git(bare, 'for-each-ref', '--format=%(objectname)', 'refs/heads/8-task'), '');
});

function retirementFixture(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'arc-branch-retirement-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { bare, git } = retirementRepository(root);
  const api = gitStagingPublisherApi(
    token,
    () => assert.fail('Retirement dispatched a merge'),
    undefined,
    undefined,
    retireBareBranches(bare, 'staging'),
  );
  return { bare, git, api };
}

function retirementRepository(root: string) {
  const bare = join(root, 'remote.git');
  const work = join(root, 'work');
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', '--bare', bare]);
  execFileSync('git', ['init', '-q', '-b', 'staging', work]);
  git(work, 'config', 'user.name', 'Fixture');
  git(work, 'config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(work, 'file.txt'), 'base');
  git(work, 'add', 'file.txt');
  git(work, 'commit', '-qm', 'base');
  git(work, 'remote', 'add', 'origin', bare);
  git(work, 'push', '-q', 'origin', 'staging');
  for (const [branch, content, base] of [
    ['7-task', 'landed', 'staging'],
    ['8-task', 'unmerged', 'staging'],
  ] as const) {
    git(work, 'switch', '-c', branch, base);
    writeFileSync(join(work, 'file.txt'), content);
    git(work, 'commit', '-qam', branch);
    git(work, 'push', '-q', 'origin', branch);
  }
  git(work, 'switch', 'staging');
  git(work, 'merge', '-q', '--no-ff', '7-task', '-m', 'merge task');
  git(work, 'push', '-q', 'origin', 'staging');
  return { bare, git };
}
