import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { providerDispatch } from '../../src/provider-dispatch.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

test('the admission lock covers the dispatch and releases on failure', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'arc-provider-dispatch-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'provider.lock');
  const dispatch = providerDispatch(path);

  await assert.rejects(
    dispatch(async () => {
      const competing = spawnSync('/usr/bin/flock', ['--nonblock', path, '/usr/bin/true']);
      assert.equal(competing.status, 1);
      throw new Error('fixture error');
    }),
    /fixture error/,
  );

  const released = spawnSync('/usr/bin/flock', ['--nonblock', path, '/usr/bin/true']);
  assert.equal(released.status, 0);
});
