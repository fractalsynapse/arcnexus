import { attachedWorker } from '../../../../packages/execution/tests/fixtures/worker-mcp.js';
import { writeFileSync } from 'node:fs';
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
import { postgresClient } from '../../../../packages/execution/src/postgresql-provider.js';
import { PassThrough } from 'node:stream';
import { AppServerConnection } from '../../../../packages/execution/src/app-server.js';
import { ManagedWorkers, PrivatePostgres } from '../../../launcher/src/index.js';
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
  const project = new ProductionCheckFixture(t, 'postgresql');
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
    for (const field of Object.keys(saved.declaration!)) {
      if (field === 'command') continue;
      task.config.postgresql = {
        ...saved,
        declaration: { ...saved.declaration!, [field]: 'foreign' },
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
    task.config.postgresql = { ...saved, declaration: { ...saved.declaration!, command: pending } };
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

const regression = { intent: 'Retain receipt', assertion: 'missing receipt', status: 1 };
const regressionCommand = 'node --test-reporter=tap nested/command.mjs';
for (const [id, selected, status] of [
  [command, scope, 0],
  [regressionCommand, { ...scope, expected: 'fail', regression }, 1],
] as const)
  test(
    'CO-32 lost acknowledgement replays a verified exit ' + status + ' without a second server',
    { skip },
    async (t) => {
      const opened = await open(t);
      const { task, owner, fixture } = opened;
      task.config.postgresql!.declaration = undefined;
      const admission = task.config.postgresql!.admission!;
      await loseAcknowledgement(task, t, id, selected);
      const [saved] = await fixture.requests.requiredChecks(fixture.caller, owner.request);
      assert(saved);
      const log = saved.artifacts[0]!;
      rmSync(log);
      const next = await afterInterruptedRecovery(opened);
      const prepare = t.mock.method(opened.provider, 'prepare');
      const recovered = await next.check(id, t.signal, selected);
      assert.equal(recovered.status, status, recovered.diagnostic);
      if (status) {
        assert.deepEqual(recovered.regression, regression);
        const changed = await next.check(id, t.signal, {
          ...selected,
          regression: { ...regression, assertion: 'unrelated' },
        });
        assert.equal(changed.regression, undefined);
      }
      assert.equal(recovered.log, log);
      assert.equal(prepare.mock.callCount(), 0);
      await assert.rejects(admission.complete(saved));
      assert.equal(
        (await fixture.requests.requiredChecks(fixture.caller, owner.request)).length,
        1,
      );
    },
  );

async function loseAcknowledgement(
  task: HostTask,
  t: TestContext,
  id: string,
  selected: Parameters<HostTask['check']>[2],
) {
  const admission = task.config.postgresql!.admission!;
  const complete = admission.complete;
  admission.complete = async (result) => {
    await complete(result);
    throw new Error('lost acknowledgement');
  };
  await assert.rejects(task.check(id, t.signal, selected), /lost acknowledgement/);
  admission.complete = complete;
  const replay = await task.check(id, t.signal, selected);
  assert.equal(replay.status, null);
  assert.match(replay.diagnostic ?? '', /reconcil/i);
}

async function managedCheck(t: TestContext) {
  const opened = await open(t);
  const { owner, task, fixture } = opened;
  const account = new AppServerConnection(new PassThrough(), new PassThrough());
  const manager = new ManagedWorkers(account);
  t.after(async () => {
    await manager.close();
    account.close();
  });
  const lease = await manager.allocate(
    owner.request,
    task.worktree!,
    task.config.storage,
    undefined,
    { request: owner.request, postgresqlImage: image! },
  );
  const client = postgresClient(lease.control, image!);
  task.config.postgresql = hostedPrivateCheck(owner, fixture.requests, undefined, client);
  return { ...opened, client };
}

test('EX-40/41 the managed worker socket supplies only its captured check', { skip }, async (t) => {
  const { task, owner, fixture, client } = await managedCheck(t);
  const result = await task.check(command, t.signal, scope);
  assert.equal(result.status, 0, result.diagnostic ?? readFileSync(result.log, 'utf8'));
  const [saved] = await fixture.requests.requiredChecks(fixture.caller, owner.request);
  assert(saved);
  assert.equal(saved.assignment.candidate, snapshotDigest(task.worktree!));
  await assert.rejects(
    client.prepare({ ...saved.assignment, receipt: 'other' }, t.signal),
    /Foreign/,
  );
});

test(
  'VI-9 private SQL captures predicted red and corrected green through Shell on one receipt',
  { skip },
  async (t) => {
    const opened = await managedCheck(t);
    await predictAndCorrect(t, opened.task);
    await confirmResults(opened);
  },
);

async function predictAndCorrect(t: TestContext, task: HostTask) {
  const baseline = join(task.worktree!, 'baseline');
  const original = readFileSync(baseline);
  const intent = regression.intent;
  const { call } = await attachedWorker(t, task, scope.owner, scope.activity, [
    { id: intent, description: intent },
  ]);
  const red = await call('arc-expect', { command: regressionCommand, ...regression });
  assert.equal(red.status, 0, red.stdout);
  writeFileSync(baseline, 'corrected');
  try {
    const green = await call(regressionCommand);
    assert.equal(green.status, 0, green.stdout);
  } finally {
    writeFileSync(baseline, original);
  }
}

async function confirmResults({ fixture, owner }: Awaited<ReturnType<typeof open>>) {
  const results = await fixture.requests.requiredChecks(fixture.caller, owner.request);
  assert.deepEqual(
    results.map((item) => item.outcome.kind),
    ['failed', 'passed'],
  );
  assert.notEqual(results[0]!.assignment.candidate, results[1]!.assignment.candidate);
  assert.deepEqual(
    results.map((item) => item.outcome.tests?.failed),
    [1, 0],
  );
}

for (const registered of [false, true])
  test(
    'CO-32 replacement disposes interrupted storage ' +
      (registered ? 'after' : 'before') +
      ' Docker registration',
    { skip },
    async (t) => {
      const opened = await open(t);
      const { task, owner, fixture, provider, root } = opened;
      const admission = task.config.postgresql!.admission!;
      losePreparation(opened, t.signal, registered);
      try {
        await assert.rejects(task.check(command, t.signal, scope), /worker lost/);
        const pending = (await fixture.requests.claimedRequiredChecks(owner))[0]!.assignment;
        const next = await afterInterruptedRecovery(opened, freshProvider(t, root));
        const result = await next.check(command, t.signal, scope);
        assert.equal(result.status, 0, result.diagnostic);
        const [saved] = await fixture.requests.requiredChecks(fixture.caller, owner.request);
        assert(saved);
        assert.notEqual(saved.assignment.attempt, pending.attempt);
        await assert.rejects(admission.complete({ ...saved, assignment: pending }));
        assert.deepEqual(readdirSync(root), []);
      } finally {
        for (const { assignment } of await fixture.requests.requiredCheckHistory(
          fixture.caller,
          owner.request,
        ))
          await provider.dispose(assignment);
      }
    },
  );

function losePreparation(
  { task, provider, root }: Awaited<ReturnType<typeof open>>,
  signal: AbortSignal,
  registered: boolean,
) {
  const admission = task.config.postgresql!.admission!;
  const assign = admission.assign;
  admission.assign = async (input) => {
    await assign(input);
    if (registered) await provider.prepare(input, signal);
    else {
      const unavailable = new PrivatePostgres(root, 'sha256:' + '0'.repeat(64));
      await assert.rejects(
        unavailable.prepare({ ...input, provider: unavailable.provider }, signal),
        /image/i,
      );
    }
    throw new Error('worker lost before preparation reply');
  };
}
function freshProvider(t: TestContext, root: string) {
  const fresh = mkdtempSync('/tmp/arc-pg-');
  t.after(() => rmSync(fresh, { recursive: true, force: true }));
  const other = new PrivatePostgres(fresh, image!);
  const prepare = other.prepare.bind(other);
  other.prepare = async (...args) => {
    assert.deepEqual(readdirSync(root), []);
    return prepare(...args);
  };
  return other;
}

async function afterInterruptedRecovery(
  opened: Awaited<ReturnType<typeof open>>,
  provider = opened.provider,
) {
  const interrupted = await replacement(opened);
  return (await replacement({ ...interrupted, provider })).task;
}

async function replacement(opened: Awaited<ReturnType<typeof open>>) {
  const { task, owner, fixture, provider } = opened;
  task.journal.close();
  assert(await fixture.requests.recover(owner, (worker) => worker === owner.worker));
  const next = { ...owner, worker: crypto.randomUUID(), revision: 'required-check-test-candidate' };
  assert(await fixture.requests.claim(next));
  const journal = fixture.journal(next, task.goal);
  const resumed = new HostTask(
    { ...task.config, postgresql: hostedPrivateCheck(next, fixture.requests, undefined, provider) },
    task.goal,
    journal,
  );
  resumed.worktree = task.worktree;
  return { ...opened, task: resumed, owner: next };
}
