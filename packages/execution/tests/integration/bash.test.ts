import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Shell } from '../../../shell/src/index.js';
import { confinedBash } from '../../src/index.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
const binary = '/usr/bin/bash';

const grants = {
  commands: ['printf', 'rg', 'bash'],
  scripts: [],
  environment: 'test',
  verification: [],
};

test(
  'SH-2 native Bash isolates temporary scripts, dependencies and persistent source',
  native,
  async (t) => {
    const workspace = mkdtempSync(join(tmpdir(), 'arc-bash-'));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    const file = join(workspace, 'source');
    writeFileSync(file, 'original');
    const version = execFileSync(binary, ['-c', 'printf %s "$BASH_VERSION"'], { encoding: 'utf8' });
    const runtime = { workspace, version, executables: ['rg'], signal: t.signal };
    const shell = new Shell().bind(grants, await confinedBash(runtime));
    const run = (exec: string) => shell({ action: 'bash', exec });
    const result = await run(
      'printf "%s" "rg original source" > /tmp/test && bash /tmp/test | rg original',
    );
    assert.deepEqual(result, { status: 0, stdout: 'original\n', stderr: '' });
    assert.match(
      JSON.stringify(await run('printf changed > source')),
      /Read-only|Permission denied/,
    );
    assert.match(
      JSON.stringify(await run("bash -c 'unauthorized; /usr/bin/id'")),
      /not found|No such file/,
    );
    assert.equal(readFileSync(file, 'utf8'), 'original');
    await assert.rejects(confinedBash({ ...runtime, version: 'wrong' }), /Bash version/);
    await assert.rejects(
      confinedBash({ ...runtime, executables: ['unavailable-program'] }),
      /unavailable-program/,
    );
  },
);
