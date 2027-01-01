import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { active } from '../../src/contribution-context.js';
import type { ComposeResult, ComposeRunner } from '../../src/development-compose.js';
import {
  developmentServiceBroker,
  manageDevelopmentServices,
  runDevelopmentServiceCheck,
} from '../../src/development-stack.js';
import type { ContributionWorkspace } from '../../src/milestone-workspace.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

type Call = { args: readonly string[] };

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), 'arcnexus-dev-stack-'));
  execFileSync('git', ['init', '-q'], { cwd: directory });
  writeFileSync(join(directory, 'probe.txt'), 'probe\n');
  execFileSync('git', ['add', 'probe.txt'], { cwd: directory });
  return directory;
}

function fixture(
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
  const notes: unknown[] = [];
  const task = {
    worktree: workspace(),
    config: { composeRunner: runner },
    capture: { project: { developmentCompose: '.arc/architecture/compose.yaml' } },
    note: (event: unknown) => notes.push(event),
  };
  return { calls, notes, runner, task };
}

function withScope<T>(branch: string, work: () => Promise<T>) {
  return active.run({ branch } as ContributionWorkspace, work);
}

function checkHandler(args: readonly string[]): ComposeResult {
  if (args.includes('config'))
    return {
      status: 0,
      stdout: JSON.stringify({ services: { tests: { working_dir: '/workspace' } } }),
      stderr: '',
    };
  if (args.includes('images'))
    return {
      status: 0,
      stdout: JSON.stringify([{ Service: 'tests', ID: 'sha256:img' }]),
      stderr: '',
    };
  if (args.includes('exec')) return { status: 0, stdout: 'ok\n', stderr: '' };
  return { status: 0, stdout: '', stderr: '' };
}

test('milestone lifecycle starts and stops only the scoped development project', async () => {
  const first = fixture();
  const second = fixture();
  await withScope('milestone-a', () =>
    manageDevelopmentServices(first.task, new AbortController().signal, 'up'),
  );
  await withScope('milestone-b', () =>
    manageDevelopmentServices(second.task, new AbortController().signal, 'up'),
  );
  assert.notEqual(first.calls[0]!.args[2], second.calls[0]!.args[2]);
  await withScope('milestone-a', () =>
    manageDevelopmentServices(first.task, new AbortController().signal, 'down'),
  );
  assert.ok(first.calls.some(({ args }) => args.includes('down')));
  assert.ok(first.notes.some((note) => 'developmentServices' in (note as object)));
  assert.ok(first.notes.some((note) => 'developmentServicesStopped' in (note as object)));
});

test('service checks execute in the bound Compose service and retain evidence', async () => {
  const fixtureData = fixture(checkHandler);
  const log = join(fixtureData.task.worktree, 'check.log');
  const result = await withScope('milestone-a', () =>
    runDevelopmentServiceCheck(
      fixtureData.task,
      'check',
      'tests',
      'npm',
      ['test'],
      log,
      new AbortController().signal,
    ),
  );
  assert.equal(result.status, 0);
  assert.equal(result.serviceCwd, '/workspace');
  assert.equal(result.images.tests, 'sha256:img');
  assert.ok(result.source.length === 64);
  assert.ok(fixtureData.calls.some(({ args }) => args.includes('exec')));
});

test('the service broker binds to the active milestone project and grants', async () => {
  const fixtureData = fixture();
  const broker = await withScope('milestone-a', async () =>
    developmentServiceBroker(
      fixtureData.task,
      { tests: ['npm test'] },
      new AbortController().signal,
    ),
  );
  assert.ok(broker);
  await broker!({ action: 'exec', service: 'tests', executable: 'npm', args: ['test'] });
  assert.ok(fixtureData.calls[0]!.args.includes('compose'));
  assert.ok(
    fixtureData.calls[0]!.args.includes(
      join(fixtureData.task.worktree, '.arc/architecture/compose.yaml'),
    ),
  );
  await assert.rejects(
    () => broker!({ action: 'exec', service: 'other', executable: 'npm', args: ['test'] }),
    /unavailable/i,
  );
});

test('service checks fall back to the milestone worktree scope without a branch', async () => {
  const fixtureData = fixture(checkHandler);
  const log = join(fixtureData.task.worktree, 'check.log');
  const result = await runDevelopmentServiceCheck(
    fixtureData.task,
    'check',
    'tests',
    'npm',
    ['test'],
    log,
    new AbortController().signal,
  );
  assert.equal(result.status, 0);
  assert.ok(fixtureData.calls.some(({ args }) => args.includes('compose')));
});

test('service identity is recorded before the check can tear down the project', async () => {
  const fixtureData = fixture(checkHandler);
  const log = join(fixtureData.task.worktree, 'check.log');
  const result = await runDevelopmentServiceCheck(
    fixtureData.task,
    'check',
    'tests',
    'npm',
    ['test'],
    log,
    new AbortController().signal,
  );
  assert.equal(result.status, 0);
  const upAt = fixtureData.calls.findIndex(({ args }) => args.includes('up'));
  const imagesAt = fixtureData.calls.findIndex(({ args }) => args.includes('images'));
  const execAt = fixtureData.calls.findIndex(({ args }) => args.includes('exec'));
  assert.ok(upAt >= 0 && imagesAt > upAt && execAt > imagesAt);
});

test('a service check refuses an image built from a different candidate source', async () => {
  const fixtureData = fixture(checkHandler);
  const signal = new AbortController().signal;
  await withScope('stale-image', () => manageDevelopmentServices(fixtureData.task, signal, 'up'));
  writeFileSync(join(fixtureData.task.worktree, 'probe.txt'), 'changed\n');
  await assert.rejects(
    () =>
      withScope('stale-image', () =>
        runDevelopmentServiceCheck(
          fixtureData.task,
          'check',
          'tests',
          'npm',
          ['test'],
          join(fixtureData.task.worktree, 'check.log'),
          signal,
        ),
      ),
    /stale for candidate source/,
  );
});
