import { Coordination } from '../../../coordination/src/index.js';
import { HostTask } from '../../src/index.js';
import { verifyStage, verifyActivityCommands } from '../../../verification/src/index.js';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { CommandObservation } from '../../src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { OwnershipProject } from '../../../architecture/tests/integration/ownership-project.js';
import { prepare, root, commit } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyLandedChecks, orderedChecks, orderedStageChecks } from '../../src/index.js';
import type { LandedCheckPolicy } from '../../../architecture/src/index.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

function landedFixture(t: TestContext, policy: LandedCheckPolicy) {
  const project = new OwnershipProject(t);
  const base = project.capture;
  const command = 'cat contracts/guide.md';
  project.yaml(root + 'project.yaml', {
    ...base.project,
    checks: { ...base.project.checks, [policy]: [command] },
  });
  const revision = commit(project);
  const authority = new Architecture().captureAuthority(project.root, revision);
  const task = detachedTask(t, authority);
  project.write('contracts/guide.md', 'changed');
  const landed = commit(project);
  project.git('checkout', '--detach', revision);
  return { task, authority, landed, issueWorkspace: project.root, command };
}

function detachedTask(t: TestContext, authority: ReturnType<Architecture['captureAuthority']>) {
  const storage = join(authority.source.root, '.git');
  const journal = new Coordination(storage).admit(authority.source.remote, 'Review landing');
  assert('close' in journal);
  const task = new HostTask(
    {
      capture: authority,
      common: storage,
      storage,
      executable: 'codex',
      base: 'staging',
      fresh: true,
      runtime: { image: 'fixture-image', base: 'fixture-base' },
    },
    'Review landing',
    journal,
  );
  task.worktree = authority.source.root;
  t.after(() => task.close());
  return task;
}

for (const policy of ['staging', 'production'] as const)
  test(
    policy + ' checks use the exact landed tree and preserve the issue worktree',
    { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
    async (t) => {
      const { task, authority, landed, issueWorkspace, command } = landedFixture(t, policy);
      const results = await verifyLandedChecks(
        task,
        authority,
        landed,
        new AbortController().signal,
        policy,
      );
      assert.equal(task.worktree, issueWorkspace);
      assert.equal(
        readFileSync(issueWorkspace + '/contracts/guide.md', 'utf8'),
        authority.source.read('contracts/guide.md'),
      );
      assert.deepEqual(
        results.map((event) => event.command),
        [command],
      );
      assert.equal(results[0]?.status, 0);
      assert.match(results[0]!.log, new RegExp(policy + '-command\\.log$'));
      assert.equal(readFileSync(results[0]!.log, 'utf8'), 'changed');
      assert(!existsSync(join(task.config.storage, policy + '-checkouts', task.taskID)));
      assert.equal(
        task.observations<{ check?: unknown }>().some(({ check }) => check),
        false,
      );
    },
  );

test('independent provider verification starts alongside confined verification but preserves evidence order', async (t) => {
  const { capture, local, hosted, service } = stageFixture(new OwnershipProject(t), 'acceptance');
  const authority = capture([local, service]);
  const requests = [local, hosted, local].map((id) => ({ id }));
  const order: string[] = [];
  const evidence = await orderedChecks(authority, requests, async ({ id }) => {
    order.push(id);
    await Promise.resolve();
    order.push('done ' + id);
    return id;
  });
  assert.deepEqual(order, [
    local,
    hosted,
    'done ' + local,
    'done ' + hosted,
    local,
    'done ' + local,
  ]);
  assert.deepEqual(evidence, [local, hosted, local]);
});

function stageFixture(project: OwnershipProject, stage = 'staging') {
  const architecture = new Architecture();
  const revision = prepare(project, { commands: ['npm test'], services: ['tests'] });
  const base = architecture.captureAuthority(project.root, revision).project;
  const local = 'npm test';
  const hosted = 'npm test -- hosted';
  const service = { command: hosted, service: 'tests', parallelWith: local };
  const capture = (staging: unknown[]) => {
    project.yaml(root + 'project.yaml', { ...base, checks: { ...base.checks, [stage]: staging } });
    return architecture.captureAuthority(project.root, commit(project));
  };
  return { capture, local, hosted, service };
}

test('ARC-30 only a captured adjacent local and service pair may overlap', async (t) => {
  const { capture, local, hosted, service } = stageFixture(new OwnershipProject(t));
  const authority = capture([local, service, 'npm test -- later']);
  const order: string[] = [];
  const results = await orderedStageChecks(
    authority,
    'staging',
    async (command) => {
      order.push(command);
      await Promise.resolve();
      order.push('done ' + command);
      return command;
    },
    (command) => command === local,
  );
  assert.deepEqual(order, [local, hosted, 'done ' + local, 'done ' + hosted]);
  assert.deepEqual(results, [local, hosted]);
  for (const bad of [
    [service],
    [local, 'npm test -- other', service],
    [{ command: local, service: 'tests' }, service],
  ])
    assert.throws(() => capture(bad), /parallelWith/);
});

test('ARC-30 stage failure waits for the independent command before teardown', async (t) => {
  const { capture, local, hosted, service } = stageFixture(new OwnershipProject(t));
  const authority = capture([local, service, 'npm test -- later']);
  const finished: string[] = [];
  await assert.rejects(
    orderedStageChecks(authority, 'staging', async (command) => {
      if (command === local) throw new Error('local failure');
      await new Promise<void>((resolve) => setImmediate(resolve));
      finished.push(command);
    }),
    /local failure/,
  );
  assert.deepEqual(finished, [hosted]);
});

function stageRuntime(t: TestContext, staging?: unknown[]) {
  const project = new OwnershipProject(t);
  const { capture, local } = stageFixture(project);
  const authority = capture(staging ?? [local, 'npm test -- later']);
  const worktree = project.root;
  const { checks, events, inputs } = verificationRuntime(worktree);
  const run = () => verifyStage(authority, 'staging', { worktree, signal: t.signal, checks });
  return { project, run, authority, inputs, checks, events };
}

test(
  'VI-1 exact stage commands bind the admitted source and halt after a failed command',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { project, events, authority, run, inputs } = stageRuntime(t);
    project.write(
      'package.json',
      JSON.stringify({ name: 'test', scripts: { test: 'test ! -e .git && echo' } }),
    );
    const success = await run();
    assert.equal(success.accepted, true);
    assert.deepEqual(success.checks, events);
    assert.deepEqual(
      events.map((e) => e.command),
      ['npm test', 'npm test -- later'],
    );
    assert.equal(events[0]!.inputs.authority, authority.source.revision);
    assert.notEqual(events[0]!.inputs.source, inputs.source);
    project.write('package.json', JSON.stringify({ name: 'test', scripts: { test: 'exit 1' } }));
    const failure = await run();
    assert.equal(failure.accepted, false);
    assert.equal(failure.checks.length, 1);
    assert.equal(failure.checks[0]!.status, 1);
    inputs.runtime = '';
    await assert.rejects(run(), /incomplete/i);
  },
);

test(
  'VI-1 a changed candidate cannot inherit stage acceptance',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { project, run, checks } = stageRuntime(t);
    project.write('package.json', JSON.stringify({ name: 'test', scripts: { test: 'echo' } }));
    const retain = checks.retain;
    checks.retain = (event) => {
      retain(event);
      project.write('plan.md', 'changed');
    };
    await assert.rejects(run(), /source changed/i);
  },
);

test(
  'VI-18 stage checks preserve a commit with a non-UTF-8 message',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { project, run } = stageRuntime(t, [{ command: 'npm test', git: 'inventory' }]);
    const commit = project.git('cat-file', 'commit', 'HEAD');
    const revision = execFileSync('git', ['hash-object', '-w', '-t', 'commit', '--stdin'], {
      cwd: project.root,
      input: Buffer.concat([Buffer.from(commit), Buffer.from([0xe9, 10])]),
      encoding: 'utf8',
    }).trim();
    project.git('update-ref', 'HEAD', revision);
    project.write('package.json', JSON.stringify({ name: 'test', scripts: { test: 'echo' } }));
    assert.equal((await run()).accepted, true);
  },
);

test(
  'VI-18 stages reject mixed runtime evidence and changed Git inventory',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    for (const drift of ['runtime', 'index']) {
      const { project, run, checks, inputs } = stageRuntime(t, [
        { command: 'npm test', git: 'inventory' },
        'npm test -- later',
      ]);
      project.write('package.json', JSON.stringify({ name: 'test', scripts: { test: 'echo' } }));
      checks.retain = () => {
        if (drift === 'runtime') inputs.runtime = 'changed';
        else project.git('add', 'package.json');
      };
      await assert.rejects(run(), /stage inputs changed/i);
    }
    const { run } = stageRuntime(t, []);
    assert.equal((await run()).accepted, false);
  },
);

test(
  'VI-1 losing a claim between activity commands prevents the next execution',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const project = new OwnershipProject(t);
    const commands = ['npm test', 'npm test -- later'];
    const revision = prepare(project, { commands: ['npm test'], verification: commands });
    const authority = new Architecture().captureAuthority(project.root, revision);
    project.write('package.json', JSON.stringify({ name: 'fixture', scripts: { test: 'echo' } }));
    const worktree = project.root;
    const { checks, events } = verificationRuntime(worktree);
    const validate = async () => {
      if (events.length) throw new Error('The worker lost its claim');
    };
    const runtime = { checks, validate, worktree, signal: t.signal };
    const selection = { component: 'beta', activity: 'maintenance' };
    await assert.rejects(
      verifyActivityCommands(authority, selection, runtime, events),
      /lost its claim/,
    );
    assert.deepEqual(
      events.map((e) => e.command),
      [commands[0]],
    );
  },
);

function verificationRuntime(worktree: string) {
  const events: CommandObservation[] = [];
  const inputs = {
    source: 'other',
    authority: 'other',
    runtime: 'image',
    parser: 'bash',
    scripts: 'none',
    dependencies: 'none',
    services: 'none',
  };
  const checks = {
    inputs: () => inputs,
    retain: (event: CommandObservation) => {
      events.push(event);
    },
    log: () => join(worktree, '.git', 'log-' + events.length),
  };
  return { checks, events, inputs };
}

test(
  'VI-18 HostTask verifies only the declared command and reuses matching current evidence',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const project = new OwnershipProject(t);
    const id = 'cat contracts/guide.md';
    const revision = prepare(project, { commands: ['cat'], verification: [id] });
    const task = detachedTask(t, new Architecture().captureAuthority(project.root, revision));
    const scope = { owner: 'beta', activity: 'maintenance' };
    const run = () => task.check(id, t.signal, scope);
    await assert.rejects(
      task.check('cat contracts/project.md', t.signal, scope),
      /unavailable|unauthorized/i,
    );
    const first = await run();
    assert.equal(first.status, 0);
    assert.match(readFileSync(first.log, 'utf8'), /Fixture guide/);
    assert.equal((await run()).log, first.log);
    project.write('contracts/guide.md', 'Changed content');
    const second = await run();
    assert.notEqual(second.log, first.log);
    assert.equal(readFileSync(second.log, 'utf8'), 'Changed content');
    await assert.rejects(task.check(id, t.signal), /unavailable|unauthorized/i);
  },
);

test(
  'ARC-25 Host-only verification runs the exact check without opening a model session',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const project = new OwnershipProject(t);
    const worktree = project.root;
    const architecture = new Architecture();
    const capture = architecture.captureAuthority(
      worktree,
      prepare(project, { commands: ['cat'], verification: ['cat result.txt'] }),
    );
    const beta = capture.components.beta!;
    const maintenance = {
      ...beta.activities.maintenance,
      executor: 'host',
      profile: undefined,
      shell: {},
    };
    project.yaml(root + 'components/beta.yaml', { ...beta, activities: { maintenance } });
    const authority = architecture.captureAuthority(worktree, commit(project));
    const { checks, events } = verificationRuntime(worktree);
    const selection = { component: 'beta', activity: 'maintenance' };
    const runtime = { checks, worktree, signal: t.signal, validate: async () => {} };
    project.write('result.txt', 'verified');
    const result = await verifyActivityCommands(authority, selection, runtime, events);
    assert.equal(result.accepted, true);
    assert.deepEqual(
      events.map((e) => e.command),
      ['cat result.txt'],
    );
    assert.equal(readFileSync(events[0]!.log, 'utf8'), 'verified');
    assert.throws(() => authority.inspect('beta', 'maintenance'), /Host-only/);
  },
);

test(
  'EX-42 independent activity verification refuses private checks without an admitted provider',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const project = new OwnershipProject(t);
    const worktree = project.root;
    const revision = prepare(project, {
      commands: ['node'],
      fixtures: ['postgresql'],
      verification: [{ command: 'node --version', fixture: 'postgresql' }],
    });
    const authority = new Architecture().captureAuthority(worktree, revision);
    const { checks, events } = verificationRuntime(worktree);
    const runtime = { checks, worktree, signal: t.signal, validate: async () => {} };
    await assert.rejects(
      verifyActivityCommands(
        authority,
        { component: 'beta', activity: 'maintenance' },
        runtime,
        events,
      ),
      /PostgreSQL/,
    );
    assert.deepEqual(events, []);
  },
);
