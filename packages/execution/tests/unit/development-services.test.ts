import assert from 'node:assert/strict';
import test from 'node:test';
import { ComposeServiceBroker, DevelopmentServices } from '../../src/development-services.js';
import type { ComposeResult, ComposeRunner } from '../../src/development-compose.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

type Call = { args: readonly string[] };

function fake(
  handler: (args: readonly string[]) => ComposeResult = () => ({
    status: 0,
    stdout: '',
    stderr: '',
  }),
) {
  const calls: Call[] = [];
  const runner: ComposeRunner = async (args) => {
    calls.push({ args });
    return handler(args);
  };
  return { calls, runner };
}

function services(runner: ComposeRunner, scope = 'milestone-a') {
  return new DevelopmentServices({ worktree: '/tmp/arcnexus-development', scope, runner });
}

const grants = { tests: ['npm test'], postgres: null };

function inspectionHandler(args: readonly string[]): ComposeResult {
  if (args.includes('config'))
    return {
      status: 0,
      stdout: JSON.stringify({ services: { postgres: { ports: [{ target: 5432 }] } } }),
      stderr: '',
    };
  if (args.includes('port')) return { status: 0, stdout: '127.0.0.1:49123\n', stderr: '' };
  if (args.includes('ps'))
    return {
      status: 0,
      stdout: JSON.stringify([{ Service: 'tests', Health: 'healthy' }]),
      stderr: '',
    };
  return { status: 0, stdout: 'logs\n', stderr: '' };
}

test('service inspection is scoped to the granted Compose services', async () => {
  const { calls, runner } = fake(inspectionHandler);
  const broker = new ComposeServiceBroker(services(runner).compose, grants);
  assert.deepEqual(await broker.request({ action: 'health', services: ['tests'] }), {
    status: 0,
    stdout: JSON.stringify([{ Service: 'tests', Health: 'healthy' }]),
    stderr: '',
  });
  assert.equal(
    ((await broker.request({ action: 'logs', services: ['tests'] })) as { stdout: string }).stdout,
    'logs\n',
  );
  assert.equal(
    ((await broker.request({ action: 'endpoint', services: ['postgres'] })) as { stdout: string })
      .stdout,
    '5432 -> 127.0.0.1:49123',
  );
  await assert.rejects(
    () => broker.request({ action: 'health', services: ['other'] }),
    /unavailable/i,
  );
  assert.ok(calls.every(({ args }) => args.includes('compose')));
});

test('service exec accepts only granted diagnostics and never arbitrary Docker', async () => {
  const { calls, runner } = fake();
  const broker = new ComposeServiceBroker(services(runner).compose, grants);
  assert.equal(
    (
      (await broker.request({
        action: 'exec',
        service: 'tests',
        executable: 'npm',
        args: ['test'],
      })) as { status: number }
    ).status,
    0,
  );
  assert.throws(
    () =>
      broker.request({ action: 'exec', service: 'tests', executable: 'sh', args: ['-c', 'id'] }),
    /diagnostic unavailable/i,
  );
  assert.throws(
    () =>
      broker.request({ action: 'exec', service: 'postgres', executable: 'pg_isready', args: [] }),
    /diagnostic unavailable/i,
  );
  assert.throws(
    () => broker.request({ action: 'restart', service: 'postgres' }),
    /control unavailable/i,
  );
  assert.ok(calls.every(({ args }) => args[0] === 'compose'));
});

test('restart and rebuild bind the granted service and wait for health', async () => {
  const { calls, runner } = fake();
  const broker = new ComposeServiceBroker(services(runner).compose, {
    ...grants,
    postgres: [],
  });
  await broker.request({ action: 'restart', service: 'tests' });
  assert.ok(calls.at(-2)!.args.includes('restart'));
  assert.ok(calls.at(-1)!.args.includes('--wait'));
  await broker.request({ action: 'rebuild', service: 'postgres' });
  assert.ok(calls.at(-1)!.args.includes('--build'));
  assert.throws(() => broker.request({ action: 'restart', service: 'unknown' }), /unavailable/i);
});

test('lifecycle projects stay isolated and cleanup on failure', async () => {
  const first = fake();
  const second = fake();
  const a = services(first.runner, 'milestone-a');
  const b = services(second.runner, 'milestone-b');
  await a.up();
  await b.up();
  assert.notEqual(a.compose.project, b.compose.project);
  await a.down();
  assert.ok(first.calls.some(({ args }) => args.includes('down')));
  const failing = fake((args) =>
    args.includes('up') && !args.includes('down')
      ? { status: 1, stdout: '', stderr: 'unavailable' }
      : { status: 0, stdout: '', stderr: '' },
  );
  await assert.rejects(() => services(failing.runner).up(), /unavailable/);
  assert.ok(failing.calls.some(({ args }) => args.includes('down')));
});

test('the broker is bound to the milestone Compose project', async () => {
  const { calls, runner } = fake();
  const a = services(runner, 'milestone-a');
  const broker = a.broker({ tests: ['npm test'], postgres: null });
  await broker({ action: 'exec', service: 'tests', executable: 'npm', args: ['test'] });
  assert.ok(calls[0]!.args.includes(a.compose.project));
  assert.ok(calls[0]!.args.includes('exec'));
});
