import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import {
  DevelopmentCompose,
  type ComposeResult,
  type ComposeRunner,
} from '../../src/development-compose.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

type Call = { args: readonly string[]; cwd: string };

function fake(
  handler: (args: readonly string[]) => ComposeResult = () => ({
    status: 0,
    stdout: '',
    stderr: '',
  }),
) {
  const calls: Call[] = [];
  const runner: ComposeRunner = async (args, { cwd }) => {
    calls.push({ args, cwd });
    return handler(args);
  };
  return { calls, runner };
}

function runtime(runner: ComposeRunner, project = 'arcnexus-development-test') {
  return new DevelopmentCompose({ worktree: '/tmp/arcnexus-development', project, runner });
}

test('one isolated Compose project is created for each milestone scope', async () => {
  const first = fake();
  const second = fake();
  const a = runtime(first.runner, DevelopmentCompose.projectName('milestone-a'));
  const b = runtime(second.runner, DevelopmentCompose.projectName('milestone-b'));
  await a.up();
  await b.up();
  assert.notEqual(a.project, b.project);
  assert.ok(first.calls[0]!.args.includes('-p'));
  assert.ok(first.calls[0]!.args.includes(a.project));
  assert.ok(second.calls[0]!.args.includes(b.project));
  assert.ok(first.calls[0]!.args.includes('-f'));
  assert.ok(first.calls[0]!.args[0] === 'compose');
  assert.ok(first.calls.some(({ args }) => args.includes('--wait')));
});

test('failed startup cleans only its own project', async () => {
  const calls: Call[] = [];
  const runner: ComposeRunner = async (args, { cwd }) => {
    calls.push({ args, cwd });
    return args.includes('up') && !args.includes('down')
      ? { status: 1, stdout: '', stderr: 'startup failed' }
      : { status: 0, stdout: '', stderr: '' };
  };
  await assert.rejects(() => runtime(runner).up(), /Compose up failed: startup failed/);
  assert.ok(calls.some(({ args }) => args.includes('down')));
  assert.ok(calls.every(({ args }) => args.includes('arcnexus-development-test')));
});

test('resolves service images from Compose v5 container rows', async () => {
  const { runner } = fake((args) =>
    args.includes('images')
      ? {
          status: 0,
          stdout: JSON.stringify([
            {
              ID: 'sha256:image',
              ContainerName: 'arcnexus-development-test-tests-1',
              Repository: 'arcnexus-development-test-tests',
              Tag: 'latest',
            },
          ]),
          stderr: '',
        }
      : { status: 0, stdout: '', stderr: '' },
  );
  assert.deepEqual(await runtime(runner).serviceImages(['tests']), { tests: 'sha256:image' });
});

test('restart and rebuild re-run the service and wait for health', async () => {
  const { calls, runner } = fake();
  const compose = runtime(runner);
  await compose.restart('tests');
  assert.deepEqual(calls.at(-2)!.args.slice(-2), ['restart', 'tests']);
  assert.ok(calls.at(-1)!.args.includes('--wait'));
  assert.equal(calls.at(-1)!.args.at(-1), 'tests');
  await compose.rebuild('tests');
  const rebuild = calls.at(-1)!.args;
  assert.ok(rebuild.includes('--build'));
  assert.ok(rebuild.includes('--force-recreate'));
  assert.ok(rebuild.includes('--wait'));
});

test('endpoint, logs and scoped exec use only the selected Compose service', async () => {
  const { calls, runner } = fake((args) => {
    if (args.includes('config'))
      return {
        status: 0,
        stdout: JSON.stringify({ services: { postgres: { ports: [{ target: 5432 }] } } }),
        stderr: '',
      };
    if (args.includes('port')) return { status: 0, stdout: '127.0.0.1:49123\n', stderr: '' };
    return { status: 0, stdout: 'service output', stderr: '' };
  });
  const compose = runtime(runner);
  assert.equal(await compose.endpoint('postgres'), '5432 -> 127.0.0.1:49123');
  assert.equal(await compose.logs('tests'), 'service output');
  const result = await compose.exec('tests', 'npm', ['test', '--', '--tag', 'postgresql']);
  assert.equal(result.status, 0);
  const exec = calls.at(-1)!.args;
  assert.deepEqual(exec.slice(5), [
    'exec',
    '-T',
    'tests',
    'npm',
    'test',
    '--',
    '--tag',
    'postgresql',
  ]);
  assert.ok(calls.every(({ args }) => !args.includes('run')));
});

test('the development Compose specification migrates on service start and publishes a dynamic PostgreSQL port', () => {
  const spec = parse(
    readFileSync(resolve(process.cwd(), '.arc/architecture/compose.yaml'), 'utf8'),
  ) as {
    services: Record<
      string,
      {
        command?: string[];
        ports?: string[];
        volumes?: unknown[];
        healthcheck?: { test?: string[] };
      }
    >;
  };
  assert.match(spec.services.tests?.command?.join(' ') ?? '', /migrate/);
  assert.match(spec.services.tests?.command?.join(' ') ?? '', /\$\$ARC_TEST_DATABASE_URL/);
  assert.ok(spec.services.tests?.healthcheck?.test?.length);
  assert.deepEqual(spec.services.postgres?.ports, ['127.0.0.1::5432']);
  assert.equal(spec.services.tests?.volumes, undefined);
  assert.ok(spec.services.tests?.command?.join(' ').includes('/tmp/arc-tests-ready'));
});

test('service images fall back to created containers when Compose images reports none', async () => {
  const { calls, runner } = fake((args) => {
    if (args.includes('images')) return { status: 0, stdout: 'null', stderr: '' };
    if (args.includes('ps'))
      return {
        status: 0,
        stdout: JSON.stringify([
          {
            ContainerName: 'arcnexus-development-test-tests-1',
            Service: 'tests',
            Image: 'arcnexus-development-test-tests',
          },
        ]),
        stderr: '',
      };
    return { status: 0, stdout: '', stderr: '' };
  });
  assert.deepEqual(await runtime(runner).serviceImages(['tests']), {
    tests: 'arcnexus-development-test-tests',
  });
  assert.ok(calls.some(({ args }) => args.includes('ps')));
});
