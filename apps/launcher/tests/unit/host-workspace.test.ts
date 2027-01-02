import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { HostAssignment } from '../../src/host-assignment.js';
import { provisionHostCheckout, regularPath } from '../../src/host-workspace.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['regression'] } as const;

function git(cwd: string, ...args: string[]) {
  return execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
}

function commit(work: string, name: string) {
  writeFileSync(join(work, 'message.txt'), name);
  git(work, 'add', 'message.txt');
  git(
    work,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.com',
    'commit',
    '-qm',
    name,
  );
  return git(work, 'rev-parse', 'HEAD');
}

test('provisioning replaces a Host checkout when the captured revision advances', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'arc-host-checkout-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const source = join(base, 'source.git');
  const work = join(base, 'work');
  const checkout = join(base, 'checkout');
  git(base, 'init', '--bare', '-q', source);
  git(base, 'init', '-q', work);
  const first = commit(work, 'first');
  git(work, 'push', '-q', source, 'HEAD:refs/heads/main');
  git(source, 'config', 'remote.origin.url', 'file://' + source);
  const config = (revision: string) =>
    ({ source, checkout, remote: 'file://' + source, revision }) as HostAssignment;
  provisionHostCheckout(config(first), (path) => regularPath(path, true));
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), first);
  const second = commit(work, 'second');
  git(work, 'push', '-q', source, 'HEAD:refs/heads/main');
  provisionHostCheckout(config(second), (path) => regularPath(path, true));
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), second);
});
