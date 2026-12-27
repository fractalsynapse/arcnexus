import { attachedWorker } from '../fixtures/worker-mcp.js';
import type { CommandObservation } from '../../src/command-checks.js';
import { latestCommand } from '../../../verification/src/index.js';
import assert from 'node:assert/strict';
import { symlinkSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ActivationTools } from '../../src/activation-tools.js';
import { git } from '../../src/git.js';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import type { Milestone } from '../../../direction/src/index.js';
import { steward } from '../../src/index.js';
import { CheckCacheFixture, fixtureRegression } from '../fixtures/check-cache.js';
export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
const milestone: Milestone = {
  id: 'inventory-fix',
  owner: 'owner',
  intent: 'Retain the inventory snapshot across delivery.',
  dependsOn: [],
  criteria: [{ id: 'inventory', description: 'The repaired inventory survives.' }],
  steps: ['testing', 'implementation', 'review'].map((activity) => ({ activity, checklist: [] })),
};
const assertion =
  "require('node:test')('retained inventory',()=>{if(require('node:fs').readFileSync('fixture.txt','utf8')!=='changed')require('node:assert/strict').fail('old inventory')})";
async function predict(t: TestContext, extra?: string) {
  const f = new CheckCacheFixture(t, "require('./tests/inventory.cjs')", [], true);
  const selection = { component: 'owner', activity: 'testing' };
  const tools = new ActivationTools(
    f.task,
    selection,
    { goal: 'Repair inventory', milestone, acceptance: milestone.criteria },
    t.signal,
  );
  const record = tools.commands().get('arc-expect')!;
  const request = {
    intent: 'inventory',
    assertion: 'old inventory',
    command: fixtureRegression,
    status: 1,
  };
  const reply = await record([JSON.stringify(request)]);
  assert.equal(JSON.parse(reply.stdout).deferred, true);
  assert(!reply.confirmedRegression);
  if (extra) await record([JSON.stringify({ ...request, assertion: extra })]);
  assert(!f.task.observations<{ check?: unknown }>().some((e) => e.check));
  return f;
}
async function review(t: TestContext, f: CheckCacheFixture) {
  const { task } = f;
  t.mock.method(task, 'activate', async () => ({
    kind: 'completed',
    edits: [],
    checks: [],
    summary: 'Inspected the public path and fixture.',
  }));
  return steward(new Agent(new Architecture()), task, milestone, 'review', t.signal);
}
function update(f: CheckCacheFixture, testBody: string) {
  const root = f.task.worktree!;
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests/inventory.cjs'), testBody);
  f.change();
}
test(
  'VI-9 replay applies only tests on the original commit across recovery and requires candidate green',
  native,
  async (t) => {
    const f = await predict(t);
    update(f, assertion);
    f.restart();
    const worktree = f.task.worktree!;
    const head = git(worktree, 'rev-parse', 'HEAD');
    const result = await review(t, f);
    assert.equal(result.kind, 'completed', JSON.stringify(result));
    const checks = f.task
      .observations<{ check?: { status: number; regression?: unknown } }>()
      .flatMap((e) => (e.check ? [e.check] : []));
    assert.deepEqual(
      checks.map((c) => c.status),
      [1, 0],
    );
    assert(checks[0]?.regression);
    assert.equal(git(worktree, 'rev-parse', 'HEAD'), head);
    assert.equal(readFileSync(join(worktree, 'fixture.txt'), 'utf8'), 'changed');
    assert.equal(git(worktree, 'status', '--porcelain'), '');
  },
);
for (const [reason, body] of [
  ['unrelated failure', assertion.replace('old inventory', 'another error')],
  ['unexpected pass', assertion.replace("!=='changed'", "==='never'")],
] as const) {
  test(
    'VI-9 historical ' + reason + ' cannot authorize candidate acceptance',
    native,
    async (t) => {
      const f = await predict(t);
      update(f, body);
      const result = await review(t, f);
      assert(result.kind === 'repair' && result.activity === 'testing', JSON.stringify(result));
    },
  );
}

test(
  'VI-9 two predicted assertions on a single route need one complete replay and a candidate pass',
  native,
  async (t) => {
    const f = await predict(t, 'stale total');
    update(
      f,
      assertion +
        ';' +
        assertion
          .replace('retained inventory', 'updated total')
          .replace('old inventory', 'stale total'),
    );
    const result = await review(t, f);
    assert.equal(result.kind, 'completed', JSON.stringify(result));
    const observed = f.task
      .observations<{ check?: { status: number; predictionReview?: { cases: unknown[] } } }>()
      .flatMap((e) => (e.check ? [e.check] : []));
    assert.deepEqual(
      observed.map((c) => c.status),
      [1, 0],
    );
    assert.equal(observed[0]!.predictionReview?.cases.length, 2);
  },
);
test(
  'VI-9 a replay missing a declared failure never reaches the passing candidate',
  native,
  async (t) => {
    const f = await predict(t, 'missing total');
    update(f, assertion);
    assert.equal((await review(t, f)).kind, 'repair');
  },
);

test('VI-9 a valid prediction cannot cover an unfixed candidate', native, async (t) => {
  const f = await predict(t);
  update(f, assertion.replace("!=='changed'", "!=='fixed'"));
  const result = await review(t, f);
  assert(result.kind === 'repair' && result.activity === 'implementation', JSON.stringify(result));
  const statuses = f.task
    .observations<{ check?: { status: number } }>()
    .flatMap((e) => (e.check ? [e.check.status] : []));
  assert.deepEqual(statuses, [1, 1]);
});

test('VI-9 a missing test overlay cannot verify the original assertion', native, async (t) => {
  const f = await predict(t);
  f.change();
  await assert.rejects(review(t, f), /Missing owner test/);
});

test(
  'VI-9 replay refuses a test path that resolves outside the checked writer',
  native,
  async (t) => {
    const f = await predict(t);
    const root = f.task.worktree!;
    mkdirSync(join(root, 'tests'));
    symlinkSync('../fixture.txt', join(root, 'tests/inventory.cjs'));
    f.change();
    await assert.rejects(review(t, f), /Unsafe or changed regression input/);
  },
);

test(
  'VI-9 a behavioral contribution without its predicted assertion returns to Testing before any final check',
  native,
  async (t) => {
    const f = new CheckCacheFixture(t, "require('./tests/inventory.cjs')", [], true);
    const gate = f.task.capture.components.owner!.activityFlow!.verification!;
    const owner = f.task.capture.components.owner!;
    f.task.capture = {
      ...f.task.capture,
      components: {
        ...f.task.capture.components,
        owner: {
          ...owner,
          activityFlow: {
            ...owner.activityFlow!,
            verification: { ...gate, regression: 'required' },
          },
        },
      },
    };
    update(f, assertion);
    const outcome = await review(t, f);
    assert.ok(outcome.kind === 'repair' && outcome.activity === 'testing', JSON.stringify(outcome));
    assert.match(outcome.reason, /arc-expect/);
    assert(!f.task.observations<{ check?: unknown }>().some((e) => e.check));
  },
);

test(
  'VI-9 a failed investigative Shell probe never becomes a requirement or a prediction',
  native,
  async (t) => {
    const f = new CheckCacheFixture(t, assertion, [], true);
    const { task } = f;
    const scope = { owner: milestone.owner, activity: 'testing' };
    task.note({ plan: { milestones: [milestone] } });
    const { call } = await attachedWorker(t, task, scope.owner, scope.activity, [
      ...milestone.criteria,
    ]);
    await assert.rejects(call(fixtureRegression), /old inventory/);
    const probe = task
      .observations<{ command?: CommandObservation }>()
      .findLast((e) => e.command)?.command;
    assert(probe);
    assert.equal(probe.status, 1);
    assert.equal(task.pendingCheck(scope), undefined);
    assert.equal(probe.diagnosticOnly, true);
    assert.equal(latestCommand(probe, [probe]), undefined);
    const expected = { intent: 'inventory', status: 1, assertion: 'old inventory' };
    const red = await task.check(fixtureRegression, t.signal, {
      ...scope,
      expected: 'fail',
      regression: expected,
    });
    assert.deepEqual(red.regression, expected);
    assert.notEqual(red.log, probe.log);
  },
);

test(
  'VI-9 an optional success cannot discharge a formal failure at the same cursor',
  native,
  async (t) => {
    const f = new CheckCacheFixture(t, assertion, [], true);
    const { task } = f;
    const scope = { owner: 'owner', activity: 'testing', expected: 'pass' } as const;
    const failure = await task.check(fixtureRegression, t.signal, scope);
    assert.equal(failure.status, 1);
    f.change();
    const { call } = await attachedWorker(t, task, scope.owner, scope.activity, [
      ...milestone.criteria,
    ]);
    await call(fixtureRegression);
    assert.equal(task.pendingCheck(scope)?.log, failure.log);
    f.restart();
    assert.equal(f.task.pendingCheck(scope)?.log, failure.log);
    const pass = await f.task.check(fixtureRegression, t.signal, scope);
    assert.equal(pass.status, 0);
    assert.equal(f.task.pendingCheck(scope), undefined);
  },
);

test(
  'VI-9 immediate prediction diagnostics cannot bind later sequence checks',
  native,
  async (t) => {
    const f = new CheckCacheFixture(t, assertion, [], true);
    const { task } = f;
    const { call } = await attachedWorker(t, task, 'owner', 'testing', [...milestone.criteria]);
    await assert.rejects(
      call('arc-expect', {
        intent: 'inventory',
        status: 1,
        assertion: 'different inventory',
        command: fixtureRegression,
        run: true,
      }),
      /unconfirmed|prediction|assertion/i,
    );
    assert.equal(task.pendingCheck({ owner: 'owner', activity: 'testing' }), undefined);
    const observation = task
      .observations<{ command?: CommandObservation }>()
      .findLast((e) => e.command)!.command!;
    assert.equal(observation.diagnosticOnly, true);
    assert.equal(latestCommand(observation, [observation]), undefined);
  },
);
