import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { boundBranchHead, managedRepository, type CheckoutGit } from '../../src/index.js';

export const suite = {
  owner: 'collaboration',
  level: 'unit',
  tags: ['github', 'repositories'],
} as const;

test('a managed private checkout scopes its credential and retains each verified pin', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'arc-managed-checkout-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const directory = join(parent, 'project');
  const remote = 'https://github.com/example/private.git';
  const token = 'fixture-read-token';
  const calls: string[] = [];
  let revision = 'a'.repeat(40);
  const git: CheckoutGit = async (args, cwd, config) => {
    assert.ok(!args.join(' ').includes(token));
    assert.ok(!cwd.includes(token));
    assert.equal(config['http.followRedirects'], 'false');
    const header = config['http.' + remote + '.extraHeader'];
    assert.ok(header?.includes(Buffer.from('x-access-token:' + token).toString('base64')));
    calls.push(args[0]!);
    if (args[0] === 'clone') await mkdir(args.at(-1)!);
    if (args[0] === 'config') return remote;
    if (args[0] === 'rev-parse') return revision;
    return '';
  };
  assert.equal(await managedRepository({ directory, remote, token }, git), revision);
  revision = 'b'.repeat(40);
  assert.equal(await managedRepository({ directory, remote, token }, git), revision);
  assert.equal(calls.filter((command) => command === 'clone').length, 1);
  assert.equal(calls.filter((command) => command === 'fetch').length, 2);
});

test('a managed checkout fetches a missing delivered revision without moving HEAD', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'arc-managed-revision-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const remote = 'https://github.com/example/private.git';
  const revision = 'c'.repeat(40);
  const ref = 'refs/arcnexus/retained/' + revision;
  const calls: string[][] = [];
  const git: CheckoutGit = async (args) => {
    calls.push(args);
    if (args[0] === 'config') return remote;
    if (args[0] === 'rev-parse') return revision;
    return '';
  };
  const binding = { directory, remote, revision };
  assert.equal(await managedRepository(binding, git), revision);
  assert.deepEqual(
    calls.find(([command]) => command === 'fetch'),
    [
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--',
      remote,
      revision + ':' + ref,
    ],
  );
  assert.ok(calls.some((args) => args.at(-1) === ref + '^{commit}'));
});

test('a trusted bare repository supports checkout and staging reads with no forge credential', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'arc-managed-bare-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const upstream = join(parent, 'remote.git');
  seedBare(parent, upstream);
  const remote = pathToFileURL(upstream).href;
  const directory = join(parent, 'checkout');
  const expected = localGit(upstream, 'rev-parse', 'refs/heads/staging');
  assert.equal(await managedRepository({ directory, remote }), expected);
  assert.equal(await boundBranchHead({ directory, remote }, 'staging'), expected);
  const alias = join(parent, 'alias.git');
  await symlink(upstream, alias);
  await assert.rejects(
    managedRepository({ directory, remote: pathToFileURL(alias).href }),
    /binding/,
  );
  await assert.rejects(
    boundBranchHead({ directory, remote, token: 'forge-fixture' }, 'staging'),
    /binding/,
  );
});

function seedBare(parent: string, upstream: string) {
  const source = join(parent, 'source');
  localGit(parent, 'init', '--bare', '--initial-branch=staging', upstream);
  localGit(parent, 'init', source);
  localGit(
    source,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--allow-empty',
    '-m',
    'reviewable baseline',
  );
  localGit(source, 'push', pathToFileURL(upstream).href, 'HEAD:refs/heads/staging');
}

function localGit(cwd: string, ...args: string[]) {
  return execFileSync('/usr/bin/git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
