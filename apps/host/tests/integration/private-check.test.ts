import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, existsSync, watch, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { Context } from 'cordis';
import { build } from 'esbuild';
import {
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../../packages/database/src/index.js';
import { RequiredCheckFixture } from '../../../../packages/coordination/tests/fixtures/required-check.js';
import { ProductionCheckFixture } from '../../../../packages/execution/tests/fixtures/production-check.js';
import {
  HostTask,
  snapshotDigest,
  type CommandObservation,
} from '../../../../packages/execution/src/index.js';
import { applicableCommand } from '../../../../packages/verification/src/index.js';
import { PrivatePostgres } from '../../../launcher/src/index.js';
import { hostedPrivateCheck } from '../../src/index.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['native', 'postgresql'],
} as const;
const image = process.env.ARC_TEST_POSTGRES_IMAGE;
const skip = !image || !isolatedPostgresUrl || process.env.ARCNEXUS_NATIVE_TESTS !== '1';
const scope = { owner: 'work', activity: 'testing', expected: 'pass' } as const;
const command = 'node nested/command.mjs success';

async function open(t: TestContext) {
  const context = new Context();
  await context.use(isolatedPostgresPlugin(t));
  const project = new ProductionCheckFixture(t);
  await install(project);
  const ordinary = await project.open();
  const fixture = new RequiredCheckFixture(
    context.isolatedPostgres.url,
    ordinary.capture.source.remote,
  );
  context.isolatedPostgres.beforeDrop(() => fixture.close());
  await fixture.open();
  const { owner, journal } = await fixture.admit('Private PostgreSQL verification');
  const task = new HostTask(ordinary.config, journal.goal, journal);
  task.worktree = ordinary.worktree!;
  const root = mkdtempSync('/tmp/arc-pg-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const provider = new PrivatePostgres(root, image!);
  const declaration = demand(task, owner.request, provider);
  task.config.postgresql = hostedPrivateCheck(owner, fixture.requests, declaration, provider);
  return { fixture, owner, task, provider, root };
}

async function install(project: ProductionCheckFixture) {
  const entry = fileURLToPath(
    new URL('../../../../packages/execution/tests/fixtures/postgresql-probe.js', import.meta.url),
  );
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    banner: {
      js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    },
    outfile: join(project.root, 'nested/command.mjs'),
  });

  project.git('commit', '-am', 'Use actual PostgreSQL probe');
}
function demand(task: HostTask, receipt: string, provider: PrivatePostgres) {
  return {
    owner: scope.owner,
    activity: scope.activity,
    environment: 'host',
    command,
    project: task.capture.source.remote,
    receipt: receipt,
    authority: task.capture.source.revision,
    candidate: snapshotDigest(task.worktree!),
    provider: provider.provider,
    runtime: JSON.stringify(task.config.runtime),
  };
}
test('EX-40/41/43/44 run real isolated SQL and retain exact durable proof', { skip }, async (t) => {
  const { task, owner, fixture, root } = await open(t);
  const baseline = join(task.worktree!, 'baseline');
  const before = readFileSync(baseline);
  const receipt = () => fixture.requests.read(fixture.caller, owner.request);
  const original = await receipt();
  const result = await task.check(command, t.signal, scope);
  assert.equal(result.status, 0, JSON.stringify(result) + ' ' + readFileSync(result.log, 'utf8'));
  assert.match(readFileSync(result.log, 'utf8'), /private SQL confirmed/);
  assert.deepEqual(readFileSync(baseline), before);
  assert.deepEqual(await receipt(), original);
  const [check] = await fixture.requests.requiredChecks(fixture.caller, owner.request);
  assert(check);
  assert.equal(check.outcome.kind, 'passed');
  assert.deepEqual(check.artifacts, [result.log]);
  const event = task
    .observations<{ command?: CommandObservation }>()
    .findLast((item) => item.command?.log === result.log)?.command;
  assert(event);
  assert.equal(applicableCommand(event, [event]), event);
  assert(!applicableCommand(event, [{ ...event, contribution: undefined }]));
  assert(!applicableCommand(event, [{ ...event, contribution: { ...check, artifacts: [] } }]));
  assert.deepEqual(readdirSync(root), []);
});

test(
  'EX-40 mismatched receipt, project, scope, provider, runtime or inputs never reach preparation',
  { skip },
  async (t) => {
    const { task, fixture, owner } = await open(t);
    const saved = task.config.postgresql!;
    const called = t.mock.method(saved.admission!, 'prepare');
    for (const field of Object.keys(saved.declaration)) {
      if (field === 'command') continue;
      task.config.postgresql = {
        ...saved,
        declaration: { ...saved.declaration, [field]: 'foreign' },
      };
      const result = await task.check(command, t.signal, scope);
      assert.equal(result.status, null, field);
      assert.match(result.diagnostic ?? '', /PostgreSQL/);
    }
    assert.equal(called.mock.callCount(), 0);
    assert.deepEqual(
      await fixture.requests.requiredCheckHistory(fixture.caller, owner.request),
      [],
    );
  },
);

test('EX-43 setup and disposal failures are never behavioral results', { skip }, async (t) => {
  const { task, fixture, owner } = await open(t);
  const admission = task.config.postgresql!.admission!;
  admission.prepare = async () => {
    throw new Error('no private provider');
  };
  const setup = await task.check(command, t.signal, scope);
  assert.equal(setup.status, null);
  assert.match(setup.diagnostic ?? '', /setup-failed/);
  const unchanged = await task.check(command, t.signal, scope);
  assert.match(unchanged.diagnostic ?? '', /unchanged/);
  assert.equal((await fixture.requests.requiredChecks(fixture.caller, owner.request)).length, 1);
});
test('EX-43 disposal failure invalidates even a successful SQL process', { skip }, async (t) => {
  const { task, fixture, owner } = await open(t);
  const admission = task.config.postgresql!.admission!;
  const dispose = admission.dispose;
  admission.dispose = async (input) => {
    await dispose(input);
    throw new Error('uncertain disposal');
  };
  const disposal = await task.check(command, t.signal, scope);
  assert.equal(disposal.status, null);
  assert.match(disposal.diagnostic ?? '', /cleanup-failed/);
  const results = await fixture.requests.requiredChecks(fixture.caller, owner.request);
  assert.deepEqual(
    results.map(({ outcome }) => outcome.kind),
    ['cleanup-failed'],
  );
});

test(
  'EX-43 interruption after SQL retains the partial log and disposes the exact server',
  { skip },
  async (t) => {
    const { task, owner, fixture, root } = await open(t);
    const controller = new AbortController();
    const pending = command.replace('success', 'failure');
    const saved = task.config.postgresql!;
    task.config.postgresql = { ...saved, declaration: { ...saved.declaration, command: pending } };
    const directory = dirname(task.store('probe', 'start'));
    const watcher = watch(directory, (_, name) => {
      if (!name?.endsWith('command.log')) return;
      const path = join(directory, name);
      if (existsSync(path) && readFileSync(path, 'utf8').includes('private SQL confirmed'))
        controller.abort();
    });
    try {
      await assert.rejects(task.check(pending, controller.signal, scope), { name: 'AbortError' });
    } finally {
      watcher.close();
    }
    const [check] = await fixture.requests.requiredChecks(fixture.caller, owner.request);
    assert(check);
    assert.equal(check.outcome.kind, 'interrupted');
    assert.match(readFileSync(check.artifacts[0]!, 'utf8'), /private SQL confirmed/);
    assert.deepEqual(readdirSync(root), []);
  },
);

test(
  'CO-32 exact completed work is independently rechecked before same-receipt continuation',
  { skip },
  async (t) => {
    const { task, owner, fixture, root } = await open(t);
    const first = await task.check(command, t.signal, scope);
    assert.equal(first.status, 0);
    const binding = task.config.postgresql!;
    const provider = new PrivatePostgres(root, image!);
    task.config.postgresql = hostedPrivateCheck(
      owner,
      fixture.requests,
      binding.declaration,
      provider,
    );
    const replay = await task.check(command, t.signal, scope);
    assert.equal(replay.log, first.log);
    assert.equal(replay.status, 0);
    assert.equal((await fixture.requests.requiredChecks(fixture.caller, owner.request)).length, 1);
  },
);

test(
  'CO-32 lost acknowledgement never dispatches a second server without reconciled evidence',
  { skip },
  async (t) => {
    const { task, owner, fixture } = await open(t);
    const admission = task.config.postgresql!.admission!;
    const complete = admission.complete;
    admission.complete = async (result) => {
      await complete(result);
      throw new Error('lost acknowledgement');
    };
    await assert.rejects(task.check(command, t.signal, scope), /lost acknowledgement/);
    admission.complete = complete;
    const replay = await task.check(command, t.signal, scope);
    assert.equal(replay.status, null);
    assert.match(replay.diagnostic ?? '', /reconcil/i);
    assert.equal((await fixture.requests.requiredChecks(fixture.caller, owner.request)).length, 1);
  },
);
