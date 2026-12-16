import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { commandChecks, confinedBash, type CommandObservation } from '../../src/index.js';
import { resolveCapabilities } from '../../../architecture/src/index.js';
import { applicableCommand } from '../../../verification/src/index.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

function checkGrants() {
  const bash = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const commands = ['npm test', 'node'];
  return resolveCapabilities(
    { environments: { host: { commands, bash, scripts: [] } }, groups: {}, resources: [] },
    {
      environment: 'host',
      shell: { commands },
      data: { resources: [] },
      verification: ['npm test'],
    },
    'owner',
  );
}
const identities = {
  source: 'snapshot',
  authority: 'approved',
  dependencies: 'none',
  runtime: 'image',
  parser: 'bash',
  scripts: 'none',
  services: 'none',
};
async function fixture(t: TestContext, script: string, signal = t.signal) {
  const workspace = mkdtempSync(join(tmpdir(), 'arc-native-check-'));
  const logs = mkdtempSync(join(tmpdir(), 'arc-check-log-'));
  t.after(() => {
    for (const path of [workspace, logs]) rmSync(path, { recursive: true, force: true });
  });
  writeFileSync(
    join(workspace, 'package.json'),
    JSON.stringify({ name: 'test', scripts: { test: script } }),
  );
  const grants = checkGrants();
  const events: CommandObservation[] = [];
  const services = commandChecks(grants, {
    workspace,
    signal,
    inputs: () => identities,
    log: () => join(logs, String(events.length)),
    retain: (event) => events.push(event),
  });
  const run = await confinedBash({
    workspace,
    signal,
    executables: grants.shell.commands,
    version: grants.bash,
    services,
  });
  return { run, workspace, events, identities, logs };
}

test(
  'ARC-25 an exact check retains the actual exit when the surrounding pipeline succeeds',
  native,
  async (t) => {
    const { run, workspace, events } = await fixture(
      t,
      'touch output && echo regression >&2 && exit 1',
    );
    const shell = await run('npm test || :');
    assert.equal(shell.status, 0);
    assert.equal(events.length, 1, shell.stderr);
    assert.equal(events[0]!.status, 1);
    assert.match(shell.stderr, /regression/);
    assert.equal(existsSync(join(workspace, 'output')), false);
    assert.notEqual((await run('npm test --other')).status, 0);
    assert.equal(events.length, 1);
  },
);

test('VI-1 trusted evidence binds the log and all applicable identities', native, async (t) => {
  const { run, events, identities } = await fixture(t, 'echo verified');
  const shell = await run('npm test');
  assert.equal(shell.status, 0, shell.stderr);
  const event = events[0]!;
  const required = { command: 'npm test', cwd: event.cwd, inputs: identities };
  assert.equal(applicableCommand(required, events), event);
  const unknown = { ...identities, runtime: '' };
  assert.equal(
    applicableCommand({ ...required, inputs: unknown }, [{ ...event, inputs: unknown }]),
    undefined,
  );
  for (const key of Object.keys(identities)) {
    const inputs = { ...identities, [key]: 'changed' };
    assert.equal(applicableCommand({ ...required, inputs }, events), undefined);
  }
  assert.equal(applicableCommand({ ...required, command: 'npm run test' }, events), undefined);
  writeFileSync(event.log, 'tampered');
  assert.equal(applicableCommand(required, events), undefined);
});

test(
  'VI-3 interruption retains partial diagnostics without claiming a check exit',
  native,
  async (t) => {
    const controller = new AbortController();
    const { run, events, logs } = await fixture(
      t,
      'echo started && node -e "process.stdin.resume()"',
      controller.signal,
    );
    const watcher = watch(logs, (_kind, file) => {
      if (file && readFileSync(join(logs, file), 'utf8').includes('started')) controller.abort();
    });
    t.after(() => watcher.close());
    await assert.rejects(run('npm test'), { name: 'AbortError' });
    assert.equal(events.length, 1);
    assert.equal(events[0]!.status, null);
    assert.match(events[0]!.diagnostic!, /interrupt/i);
    assert.match(readFileSync(events[0]!.log, 'utf8'), /started/);
  },
);
