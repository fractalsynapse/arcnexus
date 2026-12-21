import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AssemblyWorker } from '../../src/assembly-worker.js';
import { stackRequest } from '../../../../packages/execution/src/test-stack-protocol.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const key = 'a'.repeat(64);
const image = 'sha256:' + key;
const source = { directory: 'stack-source-Fixture', digest: 'b'.repeat(64) };
const request = { action: 'verify' as const, command: 'npm test', dependencies: key, source };

test('Assembly requests cannot choose a mount, image or replacement command', async () => {
  for (const invalid of [
    { image },
    { dependencies: '../outside' },
    { source: { ...source, directory: '../outside' } },
  ])
    assert.equal(stackRequest.safeParse({ ...request, ...invalid }).success, false);
  const worker = new AssemblyWorker('/absent', 'unit', image, request.command, async () =>
    assert.fail('unexpected Docker call'),
  );
  await assert.rejects(
    worker.run({ ...request, command: 'npm test -- changed' }, new AbortController().signal),
    /approved command/,
  );
});

test('Assembly uses an offline read-only guest and reaps the lease after interrupted attachment', async (t) => {
  const storage = mkdtempSync(join(tmpdir(), 'assembly-'));
  t.after(() => rmSync(storage, { recursive: true, force: true }));
  mkdirSync(join(storage, source.directory));
  mkdirSync(join(storage, 'dependencies', key, 'node_modules'), { recursive: true });
  let live = false;
  const signal = new AbortController();
  const worker = new AssemblyWorker(
    storage,
    'unit',
    image,
    request.command,
    async (args, active) => {
      active.throwIfAborted();
      if (args[0] === 'create') {
        assertGuest(args);
        live = true;
      } else if (args[0] === 'start') {
        signal.abort();
        active.throwIfAborted();
      } else if (args[0] === 'rm') live = false;
      else assert.equal(args[0], 'ps');
      return { status: 0, output: live ? key : '' };
    },
  );
  await assert.rejects(worker.run(request, signal.signal), { name: 'AbortError' });
  assert.equal(live, false);
});

function assertGuest(args: string[]) {
  assert.ok(
    args.includes('--network=none') &&
      args.includes('--read-only') &&
      args.includes('--cap-drop=ALL'),
  );
  assert.ok(
    args
      .filter((value) => value.startsWith('type=bind'))
      .every((value) => value.endsWith(',readonly')),
  );
  assert.deepEqual(args.slice(-3), [source.digest, 'npm', 'test']);
}
