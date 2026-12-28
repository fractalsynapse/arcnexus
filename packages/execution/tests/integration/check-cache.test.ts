import { textDigest } from '../../../foundation/src/index.js';
import { confirmedRegression } from '../../../verification/src/index.js';
import { workerMcp, attachedWorker } from '../fixtures/worker-mcp.js';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CheckCacheFixture, fixtureCommand, fixtureRegression } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

function setup(t: TestContext, probe = '') {
  const fixture = new CheckCacheFixture(t, probe);
  const run = (signal = t.signal) => fixture.task.check(fixtureCommand, signal, fixture.scope);
  return { fixture, run };
}

test(
  'VI-18 unchanged evidence survives worktree relocation and excludes ambient packages',
  native,
  async (t) => {
    const { fixture, run } = setup(t);
    const first = await run();
    assert.equal(first.status, 0);
    assert.equal(readFileSync(first.log, 'utf8'), '');
    fixture.task.note({ checkpoint: 'same checkpoint', baseRevision: 'same base' });
    assert.deepEqual(await run(), first);
    mkdirSync(join(fixture.source, 'node_modules'));
    writeFileSync(
      join(fixture.source, 'node_modules', '.package-lock.json'),
      '{"dependencies":"changed"}',
    );
    fixture.restart();
    assert.deepEqual(await run(), first);
    assert.notEqual(fixture.task.worktree, fixture.source);
    await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' });
  },
);

test('VI-18 retain the latest failed exit until the actual input changes', native, async (t) => {
  const { fixture, run } = setup(
    t,
    "const status=require('node:fs').readFileSync('fixture.txt','utf8')==='original'?37:0; console.log('fixture exit '+status); process.exit(status)",
  );
  const failed = await run();
  assert.equal(failed.status, 37);
  assert.equal(readFileSync(failed.log, 'utf8'), 'fixture exit 37\n');
  assert.equal((await run()).log, failed.log);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.log, failed.log);
  fixture.change();
  const passed = await run();
  assert.notEqual(passed.log, failed.log);
  assert.equal(passed.status, 0);
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
});

test('VI-18 a missing or modified latest log never exposes an older success', native, async (t) => {
  const { fixture, run } = setup(t);
  const first = await run();
  const events = fixture.task.observations<{
    command?: import('../../src/index.js').CommandObservation;
  }>();
  const command = events.findLast((event) => event.command)?.command;
  assert(command);
  const log = fixture.task.store('missing.log', 'failure');
  fixture.task.note({ command: { ...command, log, status: 37 } });
  unlinkSync(log);
  const second = await run();
  assert.notEqual(second.log, first.log);
  assert.notEqual(second.log, log);
  writeFileSync(second.log, 'tampered');
  const third = await run();
  assert.notEqual(third.log, first.log);
  assert.notEqual(third.log, second.log);
});

test(
  'VI-18 reject ungranted arguments, missing provenance, changed inputs and expectation drift',
  native,
  async (t) => {
    const { fixture, run } = setup(t);
    const { task, scope } = fixture;
    task.note({ check: { id: fixtureCommand, status: 0, log: 'unknown' }, scope });
    const first = await run();
    assert.notEqual(first.log, 'unknown');
    const check = (id: string) => task.check(id, t.signal, scope);
    for (const suffix of [' /tmp', ' ..', ' {unresolved}', ' && cat fixture.txt', ' --network'])
      await assert.rejects(check(fixtureCommand + suffix), /Unavailable/);
    const other = await task.check(fixtureCommand, t.signal, { ...scope, activity: 'testing' });
    assert.equal(other.log, first.log);
    const negative = await task.check(fixtureCommand, t.signal, { ...scope, expected: 'fail' });
    assert.notEqual(negative.log, first.log);
    writeFileSync(join(task.worktree!, 'fixture.txt'), 'uncommitted');
    assert.notEqual((await run()).log, negative.log);
  },
);

const regression = { intent: 'Receipt continuity', assertion: 'missing receipt', status: 1 };
const predicted = { owner: 'owner', activity: 'testing', expected: 'fail', regression } as const;
const assertionProbe =
  "require('node:test')('preserve receipt', () => require('node:assert/strict').fail('missing receipt'));";

test(
  'VI-9 the Host confirms a predicted assertion in an actual complete test run',
  native,
  async (t) => {
    const { fixture } = setup(t, assertionProbe);
    const result = await fixture.task.check(fixtureRegression, t.signal, predicted);
    assert.equal(result.status, 1);
    assert.equal(result.diagnostic, undefined, readFileSync(result.log, 'utf8'));
    assert.deepEqual(result.regression, regression);
    assert.equal(fixture.task.pendingCheck(predicted), undefined);
    const history = fixture.task.observations<{ command?: { expected?: unknown } }>();
    assert.deepEqual(history.findLast(({ command }) => command)?.command?.expected, regression);
  },
);

for (const [reason, probe] of Object.entries({
  exit: 'process.exit(1)',
  unrelated: assertionProbe.replace('missing receipt', 'unrelated'),
  additional: assertionProbe + assertionProbe,
  fixture: "require('node:test')('probe', () => {throw Error('missing receipt')})",
  status: assertionProbe,
}))
  test('VI-9 the Host refuses an unconfirmed negative check: ' + reason, native, async (t) => {
    const { fixture } = setup(t, probe);
    const expected =
      reason === 'status' ? { ...predicted, regression: { ...regression, status: 37 } } : predicted;
    const result = await fixture.task.check(fixtureRegression, t.signal, expected);
    assert.match(result.diagnostic ?? '', /assertion/);
    assert.equal(fixture.task.pendingCheck(predicted)?.log, result.log);
  });

async function testingClient(t: TestContext, probe = assertionProbe) {
  const command = fixtureRegression.replace('probe.cjs', 'src/beta/probe.cjs');
  const { task, call } = await workerMcp(
    t,
    {
      commands: ['arc-expect', 'node'],
      assignedActivity: 'testing',
      files: { 'src/beta/probe.cjs': probe },
      optionalChecks: [command],
      verification: [fixtureCommand],
    },
    [{ id: regression.intent, description: 'Keep the original receipt' }],
  );
  return { task, call, command };
}

test(
  'VI-9 Shell predictions bind a real optional check to the captured milestone',
  native,
  async (t) => {
    const { task, call, command } = await testingClient(t);
    const request = { ...regression, command };
    const run = (fields: object) => call('arc-expect', fields);
    assert.match((await call('arc-expect --help')).stdout, /assertion/);
    for (const change of [
      { intent: 'other' },
      { command: fixtureCommand },
      { command: command + ' --extra' },
    ])
      await assert.rejects(run({ ...request, ...change }));
    assert.equal(
      task.observations<{ regressionIntent?: unknown }>().some((e) => e.regressionIntent),
      false,
    );
    const result = await run(request);
    assert.equal(result.status, 0, result.stdout);
    assert.deepEqual(JSON.parse(result.stdout).regression, regression);
    const events = task.observations<{ regressionIntent?: unknown; command?: unknown }>();
    const before = events.findIndex((e) => e.regressionIntent);
    assert(before >= 0 && before < events.findIndex((e) => e.command));
    assert.equal(task.pendingCheck({ owner: 'beta', activity: 'testing' }), undefined);
  },
);

test(
  'VI-9 a plain failing rerun cannot clear a pending prediction after restart',
  native,
  async (t) => {
    const { fixture } = setup(t, assertionProbe);
    const failed = await fixture.task.check(fixtureRegression, t.signal, {
      ...predicted,
      regression: { ...regression, assertion: 'unrelated' },
    });
    assert(failed.diagnostic);
    fixture.restart();
    const plain = await fixture.task.check(fixtureRegression, t.signal, {
      ...fixture.scope,
      activity: 'testing',
    });
    assert.equal(plain.status, 1);
    assert.equal(fixture.task.pendingCheck(predicted)?.log, plain.log);
  },
);

test(
  'VI-9 an observed failure cannot supply its own prediction after restart',
  native,
  async (t) => {
    const { fixture } = setup(t, assertionProbe);
    const run = () => fixture.task.check(fixtureRegression, t.signal, predicted);
    const failed = await fixture.task.check(fixtureRegression, t.signal, {
      ...predicted,
      regression: { ...regression, assertion: 'unrelated' },
    });
    assert.ok(failed.diagnostic);
    assert.equal(failed.predictionReview?.reason, 'assertion');
    fixture.restart();
    const copied = await run();
    assert.equal(copied.regression, undefined);
    assert.match(copied.diagnostic ?? '', /prediction/);
    assert.equal(fixture.task.pendingCheck(predicted)?.log, copied.log);
    assert.equal(copied.predictionReview?.reason, 'prediction');
    fixture.change();
    assert.deepEqual((await run()).regression, regression);
  },
);

test('VI-9 Shell corrects unexpected success with a fresh positive recheck', native, async (t) => {
  const { task, call, command } = await testingClient(
    t,
    "require('node:test')('passes', () => {});",
  );
  const scope = { owner: 'beta', activity: 'testing' };
  await assert.rejects(call('arc-expect', { ...regression, command }));
  const mistaken = task.pendingCheck(scope);
  assert.equal(mistaken?.status, 0);
  assert.equal((await call(command)).status, 0);
  assert.equal(task.pendingCheck(scope), undefined);
  const history = task.observations<{
    checkExpectationRepair?: { log: string };
    check?: { log: string };
  }>();
  assert.equal(
    history.findLast((e) => e.checkExpectationRepair)?.checkExpectationRepair?.log,
    mistaken.log,
  );
  assert.notEqual(history.findLast((e) => e.check)?.check?.log, mistaken.log);
});

test(
  'VI-18 each reused proof remains observable without rerunning the command',
  native,
  async (t) => {
    const { fixture, run } = setup(t);
    const first = await run();
    for (const restart of [false, true]) {
      if (restart) fixture.restart();
      const gate = {
        ...fixture.scope,
        activityVerification: { mode: 'completion', milestone: 'fixture' } as const,
      };
      for (const mode of ['completion', 'revalidation'] as const) {
        const scope = { ...gate, activityVerification: { ...gate.activityVerification, mode } };
        assert.deepEqual(await fixture.task.check(fixtureCommand, t.signal, scope), first);
      }
      const events = fixture.task.observations<{
        activityVerification?: unknown;
        reusedFrom?: string;
      }>('current');
      assert.deepEqual(
        events.filter((e) => e.activityVerification).map((e) => e.reusedFrom),
        [first.log, first.log],
      );
    }
  },
);

test('Testing refuses production writes before any intent and permits owner fixtures', (t) => {
  const { task } = new CheckCacheFixture(t);
  const edit = { path: 'src/change.ts', expected: null, content: 'export const change = true;' };
  const fixture = { ...edit, path: 'tests/fixtures/sample.ts' };
  const count = task.observations().length;
  assert.throws(
    () => task.edits('owner', 'testing', [fixture, edit]),
    /leave production.*Implementation/i,
  );
  assert.equal(task.observations().length, count);
  task.edits('owner', 'testing', [fixture]);
  task.edits('owner', 'implementation', [edit]);
});

test('VI-9 accept only the exact stack exit around a predicted TAP failure', native, async (t) => {
  const { task } = new CheckCacheFixture(t, assertionProbe);
  const check = await task.check(fixtureRegression, t.signal, predicted);
  const { command } = task
    .observations<{ command?: import('../../src/index.js').CommandObservation }>()
    .findLast((e) => e.command)!;
  assert(command);
  const raw = readFileSync(check.log, 'utf8');
  const marker = '\nArcNexus command exit 0badfeef-7247-463d-8da2-0ef320c9c601 1\n';
  const stack = { service: 'tests', source: 'snapshot', images: { tests: 'image' } };
  function confirm(text: string, managed = true) {
    const log = task.store('observed.log', text);
    return confirmedRegression(
      { ...command!, log, digest: textDigest(text), ...(managed && { stack }) },
      regression,
      [],
    );
  }
  assert.deepEqual(confirm(raw + marker), regression);
  assert.equal(confirm(raw + marker, false), undefined);
  for (const text of [
    raw,
    raw + marker + marker,
    raw + marker + 'extra',
    raw + marker.replace(' 1', ' 2'),
    raw + 'extra\n' + marker,
    ...contradictions(raw).map((text) => text + marker),
  ])
    assert.equal(confirm(text), undefined);
});

test('Testing recovery requires exact restoration and cannot replay premature production edits', async (t) => {
  const { task } = new CheckCacheFixture(t, assertionProbe);
  const path = 'src/feature.ts';
  const edit = { path, expected: null, content: 'export const feature = 1;' };
  const [observed] = task.edits('owner', 'implementation', [edit]);
  assert(observed);
  task.note({ position: { completed: 0 } });
  task.note({ owner: 'owner', activity: 'testing', edits: [observed] });
  await assert.rejects(
    task.check(fixtureRegression, t.signal, predicted),
    /restore.*src\/feature.ts/i,
  );
  assert.throws(
    () =>
      task.edits('owner', 'testing', [{ ...edit, expected: observed.after, content: 'changed' }]),
    /restore/i,
  );
  task.edits('owner', 'testing', [{ path, expected: observed.after, content: null }]);
  assert.throws(() => task.edits('owner', 'testing', [edit]), /Implementation/);
});

function contradictions(raw: string) {
  return (
    [
      ['1..1', '1..2'],
      ['# tests 1', '# tests 2'],
      ['# pass 0', '# pass 1'],
      ['# skipped 0', '# skipped 1'],
      ['# todo 0', '# todo 1'],
      ['# fail 1', '# fail 1\n# fail 0'],
    ] as const
  ).map(([before, after]) => {
    assert(raw.includes(before));
    return raw.replace(before, after);
  });
}

test(
  'VI-9 Testing completion revalidates a confirmed tool prediction after restart',
  native,
  async (t) => {
    const { fixture } = setup(t, assertionProbe);
    const milestone = { id: 'continuity', owner: predicted.owner, criteria: [regression.intent] };
    fixture.task.note({ baseRevision: 'start', plan: { milestones: [milestone] } });
    const observed = await fixture.task.check(fixtureRegression, t.signal, {
      ...predicted,
      checkOrigin: 'tool',
    });
    assert.deepEqual(observed.regression, regression);
    fixture.restart();
    const scope = { owner: predicted.owner, activity: 'testing', expected: 'fail' } as const;
    const complete = () => fixture.task.check(fixtureRegression, t.signal, scope);
    assert.deepEqual((await complete()).regression, regression);
    fixture.task.note({ plan: { milestones: [{ ...milestone, criteria: ['different'] }] } });
    assert.equal((await complete()).regression, undefined);
  },
);

test(
  'VI-9 a chained plain command cannot overwrite the regression it just confirmed',
  native,
  async (t) => {
    const { task, call, command } = await testingClient(t);
    const payload = JSON.stringify({ ...regression, command });
    await assert.rejects(call(`arc-expect '${payload}' && ${command}`), /already executed/);
    assert.equal(task.observations<{ command?: unknown }>().filter((e) => e.command).length, 1);
    assert.equal(task.pendingCheck({ owner: 'beta', activity: 'testing' }), undefined);
    assert.match((await call('arc-expect --help')).stdout, /runs the command/);
    await assert.rejects(call(command), /"status":1/);
    assert.equal(task.pendingCheck({ owner: 'beta', activity: 'testing' })?.expected, 'pass');
  },
);

const another = fixtureRegression + ' alternate';
const criterion = { id: regression.intent, description: 'Preserve the receipt' };
const alternate = { ...regression, intent: 'Distinct handoff', assertion: 'missing alternate' };
const criteria = [criterion, { id: alternate.intent, description: 'Preserve a separate handoff' }];

async function pairedChecks(t: TestContext) {
  const probe = `const alternate=process.argv.includes('alternate');
 if(!alternate){${assertionProbe}}
 if(alternate || require('fs').readFileSync('fixture.txt','utf8')==='changed'){${assertionProbe.replaceAll('receipt', 'alternate')}}`;
  const fixture = new CheckCacheFixture(t, probe, [fixtureRegression, another]);
  const { task } = fixture;
  task.note({ baseRevision: 'baseline' });
  task.note({ plan: { milestones: [{ id: 'current', owner: 'owner', criteria }] } });
  const run = (id: string, expect = regression) =>
    task.check(id, t.signal, { ...predicted, regression: expect, checkOrigin: 'tool' });
  assert.deepEqual((await run(fixtureRegression)).regression, regression);
  fixture.change();
  assert.deepEqual((await run(another, alternate)).regression, alternate);
  const { call } = await attachedWorker(t, task, 'owner', 'testing', criteria);
  await assert.rejects(call(fixtureRegression), /# fail 2/);
  assert.equal(task.pendingCheck(predicted)?.expected, 'pass');
  fixture.restart();
  return fixture;
}

test(
  'VI-9 a restarted Testing assignment requires fresh proof for both independently predicted cases',
  native,
  async (t) => {
    const fixture = await pairedChecks(t);
    const { task } = fixture;
    const pending = task.pendingCheck(predicted)!;
    const { call } = await attachedWorker(t, task, 'owner', 'testing', criteria);
    const result = await call('arc-expect', { command: fixtureRegression, ...regression });
    const fresh = JSON.parse(result.stdout);
    assert.deepEqual(fresh.regression, regression);
    assert.notEqual(fresh.log, pending.log);
    assert.deepEqual(
      fresh.predictionReview.cases.map((c: { intent: string }) => c.intent).sort(),
      criteria.map((c) => c.id).sort(),
    );
    assert.equal(task.pendingCheck(predicted), undefined);
    fixture.restart();
    assert.equal(fixture.task.pendingCheck(predicted), undefined);
    const green = await fixture.task.check(fixtureRegression, t.signal, fixture.scope);
    assert.equal(green.status, 1);
    assert.equal(green.regression, undefined);
    assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'pass');
  },
);

test('EX-14 amendment verification cannot use the ordinary checked writer', (t) => {
  const { task } = new CheckCacheFixture(t);
  task.note({
    plan: {
      milestones: [{ id: 'review', owner: 'owner', contract: 'locked.md', contribution: 'review' }],
    },
  });
  assert.throws(
    () =>
      task.edits('owner', 'implementation', [
        { path: 'src/change.ts', expected: null, content: 'change' },
      ]),
    /unavailable/,
  );
});

test(
  'VI-6 a single owner diagnostic runs through Shell and cannot discharge verification',
  native,
  async (t) => {
    const { task, scope } = new CheckCacheFixture(t, '');
    const file = 'packages/example/tests/unit/example.test.ts';
    prepareSuite(task.worktree!, file);
    const { call } = await attachedWorker(t, task, 'owner', 'implementation', []);
    const probe = 'npm run probe -- owner ';
    const result = await call(probe + file);
    assert.match(result.stdout, /selected owner packages\/example/);
    for (const path of [
      '../' + file,
      '--help',
      file + ' unexpected',
      file.replace('example/', 'foreign/'),
    ])
      await assert.rejects(call(probe + path));
    const event = task
      .observations<{ command?: import('../../src/index.js').CommandObservation }>()
      .find((e) => e.command?.diagnosticOnly)?.command;
    assert.equal(event?.command, probe + file);
    assert.equal(task.pendingCheck(scope), undefined);
    await assert.rejects(task.check(probe + file, t.signal, scope), /Unavailable/);
  },
);

function prepareSuite(root: string, file: string) {
  mkdirSync(join(root, 'packages/example/tests/unit'), { recursive: true });
  writeFileSync(join(root, file), '');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { probe: 'echo selected' } }),
  );
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }),
  );
}
