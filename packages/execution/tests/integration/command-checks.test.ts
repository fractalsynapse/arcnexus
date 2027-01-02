import { CheckCacheFixture, fixtureCommand } from '../fixtures/check-cache.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, watch } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { commandChecks, confinedBash, type CommandObservation } from '../../src/index.js';
import { resolveCapabilities } from '../../../architecture/src/index.js';
import { applicableCommand, latestCommand } from '../../../verification/src/index.js';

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
  const commands = ['npm test'];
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
function checkDirectories(t: TestContext, script: string) {
  const workspace = mkdtempSync(join(tmpdir(), 'arc-native-check-'));
  const logs = mkdtempSync(join(tmpdir(), 'arc-check-log-'));
  t.after(() => {
    for (const path of [workspace, logs]) rmSync(path, { recursive: true, force: true });
  });
  writeFileSync(
    join(workspace, 'package.json'),
    JSON.stringify({ name: 'test', scripts: { test: script } }),
  );
  return { workspace, logs };
}

async function fixture(
  t: TestContext,
  script: string,
  signal = t.signal,
  expected?: CommandObservation['expected'],
) {
  const { workspace, logs } = checkDirectories(t, script);
  const grants = checkGrants();
  const events: CommandObservation[] = [];
  const services = commandChecks(grants, {
    workspace,
    signal,
    inputs: () => identities,
    expected: () => expected,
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
    const failed = events[0]!;
    assert.equal(latestCommand(failed, events), failed);
    assert.equal(applicableCommand(failed, events), undefined);
    assert.equal(latestCommand(failed, [...events, { ...failed, status: null }]), undefined);
    assert.equal(
      latestCommand(failed, [...events, { ...failed, diagnostic: 'unavailable' }]),
      undefined,
    );
    assert.match(shell.stderr, /regression/);
    assert.equal(existsSync(join(workspace, 'output')), false);
    assert.notEqual((await run('npm test --other')).status, 0);
    assert.equal(events.length, 1);
  },
);

test('VI-1 equivalent exports preserve the actual check directory', native, async (t) => {
  const first = await fixture(t, 'pwd');
  const next = await fixture(t, 'pwd');
  assert.notEqual(first.workspace, next.workspace);
  for (const snapshot of [first, next]) {
    const result = await snapshot.run('npm test');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').at(-1), snapshot.events[0]!.cwd);
  }
  const required = next.events[0]!;
  assert.equal(applicableCommand(required, first.events), first.events[0]);
  assert.equal(required.cwd, '/workspace');
  assert.equal(applicableCommand({ ...required, cwd: '/tmp' }, first.events), undefined);
});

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

test(
  'VI-9 only the intended, independently confirmed assertion establishes red',
  native,
  async (t) => {
    const expected = { intent: 'receipt continuity', assertion: 'missing receipt', status: 1 };
    const script = "node -e \"require('node:assert/strict').fail('missing receipt')\"";
    const { run, events } = await fixture(t, script, t.signal, expected);
    assert.equal((await run('npm test')).status, 1);
    const event = events[0]!;
    const { command, cwd, inputs, log, digest } = event;
    const required = { command, cwd, inputs, expected };
    const verdict = { log, digest, failures: [expected.assertion] };
    assert.match(readFileSync(log, 'utf8'), /ERR_ASSERTION/);
    assert.equal(applicableCommand(required, events, verdict), event);
    assert.equal(applicableCommand(required, events), undefined);
    assert.equal(applicableCommand({ command, cwd, inputs }, events, verdict), undefined);
    assert.equal(
      applicableCommand(required, [{ ...event, expected: undefined }], verdict),
      undefined,
    );
    for (const change of [
      { log: 'different' },
      { digest: 'stale' },
      { failures: ['unrelated'] },
      { failures: [...verdict.failures, 'other'] },
    ])
      assert.equal(applicableCommand(required, events, { ...verdict, ...change }), undefined);
    expected.intent = 'revised';
    assert.equal(applicableCommand(required, events, verdict), undefined);
  },
);

test('VI-1 the retained check digest distinguishes invalid UTF-8 bytes', native, async (t) => {
  const { run, events } = await fixture(t, 'node -e "process.stdout.write(Buffer.from([255]))"');
  const result = await run('npm test');
  assert.equal(result.status, 0, result.stderr);
  const event = events[0]!;
  const bytes = readFileSync(event.log);
  assert.equal(bytes.at(-1), 255);
  assert.equal(applicableCommand(event, events), event);
  bytes[bytes.length - 1] = 254;
  writeFileSync(event.log, bytes);
  assert.equal(applicableCommand(event, events), undefined);
});

test('A supervised check cannot fall back to an ordinary local check', (t) => {
  const { workspace } = checkDirectories(t, 'exit 0');
  const grants = checkGrants();
  assert.throws(
    () =>
      commandChecks(
        { ...grants, shell: { ...grants.shell, supervisedChecks: ['npm test'] } },
        {
          workspace,
          signal: t.signal,
          inputs: () => identities,
          log: () => assert.fail(),
          retain: () => assert.fail(),
        },
      ),
    /supervised/i,
  );
});

test('a direct supervised regression refusal identifies the prediction client', async (t) => {
  const { workspace } = checkDirectories(t, 'exit 0');
  const grants = checkGrants();
  const command = 'npm test';
  const services = commandChecks(
    {
      ...grants,
      shell: {
        ...grants.shell,
        commands: [command, 'arc-expect'],
        verification: [],
        optionalChecks: [command],
        supervisedChecks: [command],
        checkServices: { [command]: 'tests' },
      },
    },
    {
      workspace,
      signal: t.signal,
      inputs: () => identities,
      log: () => assert.fail(),
      retain: () => assert.fail(),
      stack: supervisedStack(workspace),
      supervision: new Map([
        [command, { owner: 'example', activity: 'testing', mode: 'regression' }],
      ]),
    },
  );
  await assert.rejects(services.get(command)!([]), /arc-expect --stdin/);
});

function supervisedStack(workspace: string) {
  return {
    config: {},
    worktree: workspace,
    capture: { project: { developmentCompose: '.arc/architecture/compose.yaml' } },
  };
}

test(
  'VI-18 an unrelated Compose grant does not invalidate a local observation',
  native,
  async (t) => {
    const fixture = new CheckCacheFixture(t, '');
    const run = () => fixture.task.check(fixtureCommand, t.signal, fixture.scope);
    const initial = await run();
    assert.equal(initial.status, 0);
    const { capture } = fixture.task;
    const inspect = capture.inspectVerification.bind(capture);
    t.mock.method(capture, 'inspectVerification', (owner: string, activity: string) => {
      const selected = inspect(owner, activity);
      const { grants } = selected;
      const shell = { ...grants.shell, checkServices: { 'node test-worker.cjs': 'worker' } };
      return { ...selected, grants: { ...grants, shell } };
    });
    const next = await run();
    assert.equal(next.log, initial.log);
  },
);
