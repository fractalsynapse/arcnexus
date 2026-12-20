import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { retainedHostAction } from '../../src/host-runtime.js';
import { hostSeccomp, matchesHostPolicy, withHostPolicy } from '../../src/host-policy.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

/** Model the Docker inspect response after its CLI reads the generated filter. */
function capturePolicy() {
  return withHostPolicy(async (args) => {
    const options = args
      .filter((argument) => argument.startsWith('--security-opt='))
      .map((argument) => argument.slice('--security-opt='.length));
    const path = options.find((option) => option.startsWith('seccomp='))!.slice('seccomp='.length);
    return {
      path,
      config: {
        AppArmorProfile: 'arcnexus-host',
        Config: { User: args.find((argument) => argument.startsWith('--user='))!.slice(7) },
        HostConfig: {
          Privileged: false,
          CapAdd: [],
          MaskedPaths: [],
          ReadonlyPaths: [],
          CapDrop: args
            .filter((argument) => argument.startsWith('--cap-drop='))
            .map((argument) => argument.slice(11)),
          SecurityOpt: options
            .filter((option) => option !== 'systempaths=unconfined')
            .map((option) =>
              option.startsWith('seccomp=') ? 'seccomp=' + readFileSync(path, 'utf8') : option,
            ),
        },
      },
    };
  });
}

test('Docker receives the bundled Host policy and reuse refuses broader settings', async () => {
  const profile = await capturePolicy();
  assert.equal(existsSync(profile.path), false);
  assert.equal(matchesHostPolicy(profile.config), true);
  const settings = profile.config.HostConfig;
  assert.equal(
    matchesHostPolicy({ ...profile.config, HostConfig: { ...settings, CapAdd: ['SYS_ADMIN'] } }),
    false,
  );
  assert.equal(
    matchesHostPolicy({
      ...profile.config,
      HostConfig: { ...settings, SecurityOpt: [...settings.SecurityOpt, 'seccomp=unconfined'] },
    }),
    false,
  );
});

test('Host permits the Codex filesystem sandbox and the project check namespace sets', () => {
  const cloneRules = hostSeccomp.syscalls.filter(
    (rule) => rule.action === 'SCMP_ACT_ALLOW' && rule.names.includes('clone'),
  );
  for (const flags of [0x78020000, 0x7e020000]) {
    assert.ok(
      cloneRules.some(
        (rule) =>
          'args' in rule &&
          rule.args?.some(
            (arg) =>
              arg.index === 0 &&
              arg.op === 'SCMP_CMP_MASKED_EQ' &&
              arg.value === 0x7e020000 &&
              'valueTwo' in arg &&
              arg.valueTwo === flags,
          ),
      ),
    );
  }
});

/** Use a stopped worker with the same labels that Launcher writes at boot. */
async function releasedWorker() {
  const { config } = await capturePolicy();
  const scope = { request: 'receipt', project: 'project' };
  const host = {
    ...config,
    Id: 'container',
    Image: 'prior-image',
    Config: {
      ...config.Config,
      Labels: {
        'io.arcnexus.request': scope.request,
        'io.arcnexus.project': scope.project,
        'io.arcnexus.provider': 'provider',
        'io.arcnexus.assignment': 'prior',
      },
    },
    State: { Running: false, ExitCode: 0, Status: 'exited' },
  };
  return { host, scope };
}

test('only an exited released Host for the same receipt can be retired after rebinding', async () => {
  const { host, scope } = await releasedWorker();
  assert.equal(retainedHostAction(host, host.Image, 'prior', scope, 'provider'), 'reuse');
  assert.equal(
    retainedHostAction(host, 'approved-image', 'new', scope, 'provider'),
    'replace-released',
  );
  assert.throws(() => retainedHostAction(host, host.Image, 'new', scope, 'other'), /receipt scope/);
  for (const state of [
    { Status: 'running', Running: true, ExitCode: 0 },
    { ...host.State, ExitCode: 1 },
  ]) {
    assert.throws(
      () => retainedHostAction({ ...host, State: state }, host.Image, 'new', scope, 'provider'),
      /differs/,
    );
  }
});
