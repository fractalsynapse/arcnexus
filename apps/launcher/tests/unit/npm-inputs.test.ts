import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareNpmInputs } from '../../src/test-stack-npm.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['npm'] } as const;

test('an owner-only cached dependency becomes a separate read-only builder input', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arc-private-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, 'lock'),
    cache = join(root, 'cache'),
    directory = join(root, 'context');
  const contents = Buffer.from('locked input');
  const hash = createHash('sha512').update(contents).digest();
  const origin = 'https://registry.example.test';
  const artifact = {
    resolved: origin + '/sample.tgz',
    integrity: 'sha512-' + hash.toString('base64'),
  };
  writeFileSync(lock, JSON.stringify({ lockfileVersion: 3, packages: { sample: artifact } }));
  const name = 'sha512-' + hash.toString('hex') + '.tgz';
  const retained = join(cache, name),
    copy = join(directory, name);
  mkdirSync(cache, { mode: 0o700 });
  writeFileSync(retained, contents, { mode: 0o600 });
  await prepareNpmInputs(lock, directory, cache, [origin], t.signal);
  assert.equal(statSync(retained).mode & 0o777, 0o600);
  assert.equal(statSync(copy).mode & 0o777, 0o444);
  assert.notEqual(statSync(retained).ino, statSync(copy).ino);
  assert.deepEqual(readFileSync(copy), contents);
});
