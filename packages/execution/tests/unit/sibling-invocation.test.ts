import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { siblingInvocation } from '../../src/index.js';
import { checkMounts } from '../../src/check-sandbox.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

test('The guest supervisor reconstructs captured checks and refuses foreign launcher options', (t) => {
  const source = mkdtempSync('/tmp/assembly-');
  t.after(() => rmSync(source, { recursive: true, force: true }));
  const args = [
    '--json-status-fd',
    '3',
    ...checkMounts(source, source),
    '--chdir',
    source,
    '--',
    '/usr/bin/true',
  ];
  assert.deepEqual(siblingInvocation(args), { args, descriptors: ['out'] });
  const alias = join(source, 'alias');
  symlinkSync('/usr', alias);
  for (const invalid of [
    ['--share-net', ...args],
    args.map((arg) => (arg === source ? alias : arg)),
    args.map((arg) => (arg === source ? '/workspace' : arg)),
    args.map((arg) => (arg === '3' ? '1' : arg)),
    args.map((arg) => (arg === '--clearenv' ? '--new-session' : arg)),
    [...args.slice(0, -2), '--bind', '/', '/', '--', '/usr/bin/true'],
  ])
    assert.throws(() => siblingInvocation(invalid));
});
