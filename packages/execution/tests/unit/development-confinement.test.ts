import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

test('the development tests image and Compose service provide confined Bubblewrap prerequisites', () => {
  const dockerfile = readFileSync(resolve('apps/host/Dockerfile.development'), 'utf8');
  assert.match(dockerfile, /AS bubblewrap/);
  assert.match(dockerfile, /COPY --from=bubblewrap .*\/usr\/bin\/bwrap/);
  assert.match(dockerfile, /uidmap/);
  assert.match(dockerfile, /PLAYWRIGHT_BROWSERS_PATH=\/ms-playwright/);
  assert.match(dockerfile, /playwright install --with-deps chromium/);
  const compose = parse(readFileSync(resolve('.arc/architecture/compose.yaml'), 'utf8')) as {
    services: {
      tests: {
        build: { dockerfile: string };
        cap_drop?: string[];
        security_opt?: string[];
        command?: string[];
      };
    };
  };
  const tests = compose.services.tests;
  assert.equal(tests.build.dockerfile, 'apps/host/Dockerfile.development');
  assert.deepEqual(tests.cap_drop, ['ALL']);
  assert.deepEqual(tests.security_opt, [
    'no-new-privileges=true',
    'apparmor=arcnexus-host',
    'systempaths=unconfined',
    'seccomp=unconfined',
  ]);
  assert.ok(tests.command?.some((line) => line.includes('git init')));
  assert.ok(tests.command?.some((line) => line.includes('git remote add origin')));
});

test('a confined check executes through Bubblewrap', () => {
  const result = spawnSync(
    '/usr/bin/bwrap',
    ['--unshare-all', '--unshare-user', '--ro-bind', '/', '/', '/bin/true'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
});
