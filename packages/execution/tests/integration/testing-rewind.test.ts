import { unconfirmedPrediction } from '../../src/check.js';
import {
  requestActivity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { TestingRewindFixture, rewindMilestone } from '../fixtures/testing-rewind.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('rewound Testing sees prior completion and real original red without changing the current cursor', async (t) => {
  const fixture = new TestingRewindFixture(t);
  const context = await fixture.context();
  assert.deepEqual(context.completedActivities, ['documentation']);
  assert.deepEqual(context.previouslyCompletedActivities, ['testing', 'implementation']);
  assert.equal(context.retainedTesting.redLog, fixture.red);
  assert.equal(context.retainedTesting.completedImplementation, true);
  assert.equal(context.repair, undefined);
  assert.equal(context.response.repair.kind, 'repair');
});

test('Testing recovers original red and green evidence after both scratch files disappear', async (t) => {
  const fixture = new TestingRewindFixture(t);
  unlinkSync(fixture.red);
  unlinkSync(fixture.green);
  const context = await fixture.context();
  assert.equal(context.retainedTesting.redLog, fixture.red);
  assert.equal(context.retainedTesting.greenLog, fixture.green);
});

test('Steward corrects a repeated-red expectation using prior red and requires a new actual passing observation', async (t) => {
  const fixture = new TestingRewindFixture(t);
  assert(!(await fixture.call('fail')).isError);
  const mistaken = fixture.task.pendingCheck(fixture.scope)!;
  assert.equal(mistaken.status, 0);
  const corrected = await fixture.call('pass');
  assert(!corrected.isError, JSON.stringify(corrected));
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
  assert.equal(readFileSync(mistaken.log, 'utf8'), 'passed');
  const event = fixture.task
    .observations<{ checkExpectationRepair?: { log: string } }>()
    .findLast((v) => v.checkExpectationRepair)?.checkExpectationRepair;
  assert.equal(event?.log, mistaken.log);
  assert.equal(readFileSync(fixture.red, 'utf8'), 'not ok 1 - original regression');
});

test('correcting a caller prediction records only actual passes and never invents initial red', async (t) => {
  const fixture = new TestingRewindFixture(t, false, 0);
  await fixture.call('fail');
  assert(!(await fixture.call('pass')).isError);
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
  const observations = fixture.task.observations<{ check?: { status: number } }>();
  assert(observations.filter((event) => event.check).every((event) => event.check!.status === 0));
});

test('Implementation can correct an unexpected-pass prediction after completed Testing without breaking passing code', async (t) => {
  const fixture = new TestingRewindFixture(t, false);
  fixture.activity = 'implementation';
  fixture.task.record({
    activation: {
      milestone: 'original',
      owner: 'owner',
      index: 1,
      step: 'testing',
      outcome: { kind: 'completed', evidence: [fixture.red] },
    },
  });
  fixture.task.record({ position: { completed: 0, activities: { original: 2 } } });
  const before = JSON.stringify(fixture.task.history().findLast((event) => 'plan' in event));
  await fixture.call('fail');
  const corrected = await fixture.call('pass');
  assert(!corrected.isError, JSON.stringify(corrected));
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
  assert.equal(JSON.stringify(fixture.task.history().findLast((event) => 'plan' in event)), before);
});

test('a failed required-pass observation cannot be changed to expected-red after a rewind', async (t) => {
  const fixture = new TestingRewindFixture(t, false, 0);
  fixture.status = 37;
  await fixture.call('pass');
  assert((await fixture.call('fail')).isError);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'pass');
});

test('unexpected-pass context tells Implementation to correct its prediction without breaking code', async (t) => {
  const fixture = new TestingRewindFixture(t, false);
  fixture.activity = 'implementation';
  fixture.observation('implementation', 'fail', 0);
  const context = await fixture.context();
  assert.equal(context.failedCheck.status, 0);
  assert.deepEqual(context.correction, { required: 'pass', unexpectedPass: true });
});

test('a correction still requires a passing result when current inputs fail', async (t) => {
  const fixture = new TestingRewindFixture(t, true, 19);
  await fixture.call('fail');
  fixture.status = 37;
  await fixture.call('pass');
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.status, 37);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'pass');
  assert((await fixture.call('fail')).isError);
});

test('interruption after expectation correction retains the required passing recheck for restart', async (t) => {
  const fixture = new TestingRewindFixture(t);
  await fixture.call('fail');
  fixture.interrupted = true;
  assert((await fixture.call('pass')).isError);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'pass');
  await fixture.restart();
  fixture.interrupted = false;
  const context = await fixture.context();
  assert.deepEqual(context.correction, { required: 'pass', recheckPending: true });
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
});

for (const invalid of [
  'authority',
  'acceptance',
  'missing-log',
  'missing-green',
  'unverified-red',
  'no-red',
] as const) {
  test(`context never claims valid prior red after ${invalid}`, async (t) => {
    const fixture = new TestingRewindFixture(t, true, invalid === 'no-red' ? 0 : 37, {
      red: invalid === 'missing-log' ? null : undefined,
      green: invalid === 'missing-green' ? null : undefined,
      unverified: invalid === 'unverified-red',
    });
    if (invalid === 'authority')
      Object.assign(fixture.task.capture.source, { revision: 'changed' });
    if (invalid === 'acceptance') {
      const milestone = structuredClone(rewindMilestone);
      milestone.criteria = [{ id: 'fixed', description: 'Different requirement' }];
      fixture.task.record({
        plan: {
          focus: { purpose: 'Changed', objectives: [], constraints: [] },
          milestones: [milestone],
        },
      });
    }
    const context = await fixture.context();
    assert.equal(context.retainedTesting, undefined);
  });
}

test('Testing can restore an established red expectation after a mistaken passing prediction', async (t) => {
  const fixture = new TestingRewindFixture(t, false);
  fixture.status = 37;
  await fixture.call('pass');
  const failed = fixture.task.pendingCheck(fixture.scope)!;
  const result = await fixture.call('fail');
  assert(!result.isError, JSON.stringify(result));
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
  assert.equal(readFileSync(failed.log, 'utf8'), 'not ok 1 - original regression');
  const events = fixture.task.observations<any>();
  assert(
    events.some(({ checkExpectationRepair }) => checkExpectationRepair?.redLog === fixture.red),
  );
  assert(events.filter(({ check }) => check).every(({ check }) => check.status === 37));
});

test('interrupted established-red correction retains its actual negative recheck on restart', async (t) => {
  const fixture = new TestingRewindFixture(t, false);
  fixture.status = 37;
  await fixture.call('pass');
  fixture.interrupted = true;
  assert((await fixture.call('fail')).isError);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'fail');
  await fixture.restart();
  fixture.interrupted = false;
  const context = await fixture.context();
  assert.equal(context.correction.establishedRed, fixture.red);
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
});

for (const invalid of [
  'authority',
  'acceptance',
  'milestone',
  'missing-log',
  'new-failure',
  'prerequisite',
] as const) {
  test(`Testing cannot reuse established red after ${invalid}`, async (t) => {
    const red =
      invalid === 'missing-log'
        ? null
        : invalid === 'new-failure'
          ? 'not ok 1 - different failure'
          : undefined;
    const fixture = new TestingRewindFixture(t, false, 37, { red });
    if (invalid === 'authority') fixture.task.note({ baseRevision: 'different' });
    if (invalid === 'acceptance' || invalid === 'milestone') {
      const milestone = structuredClone(rewindMilestone);
      if (invalid === 'milestone') milestone.id = 'different';
      else milestone.criteria[0]!.description = 'Different requirement';
      fixture.task.record({
        plan: {
          focus: { purpose: 'Changed', objectives: [], constraints: [] },
          milestones: [milestone],
        },
      });
    }
    fixture.status = 37;
    await fixture.call('pass');
    if (invalid === 'prerequisite') {
      const event = fixture.task.observations<any>().findLast(({ check }) => check);
      fixture.task.note({ ...event, check: { ...event.check, prerequisite: 'dependencies' } });
    }
    assert((await fixture.call('fail')).isError);
    assert.equal(fixture.task.pendingCheck(fixture.scope)?.expected, 'pass');
  });
}

function routeFixture(t: TestContext, supervised = true) {
  const { task, scope } = new TestingRewindFixture(t, false);
  const routes = ['npm test -- owner', 'npm test -- owner --tag hosted'].map((command) => ({
    command,
    supervised: true,
  }));
  const checks = supervised ? routes : routes.map((r) => r.command);
  const activity = { ...requestActivity, shell: { commands: ['npm test', 'arc-edit'] } };
  const capture = requestAuthority({
    id: 'owner',
    owns: ['fixture.txt', 'tests'],
    activityFlow: { sequence: ['testing', 'implementation'], requested: [] },
    activities: {
      testing: { ...activity, shell: { ...activity.shell, optionalChecks: checks } },
      implementation: { ...activity, verification: checks },
    },
  });
  task.capture = { ...capture, source: task.capture.source };
  return { task, scope, routes };
}

function predictionFixture(t: TestContext, supervised = true) {
  const { task, scope, routes } = routeFixture(t, supervised);
  const prediction = { intent: 'fixed', assertion: 'observed failure', status: 1 };
  function observe(index: number, assertion?: string, authority = task.capture.source.revision) {
    const regression = { ...prediction, assertion: assertion ?? prediction.assertion };
    const log = task.store('attempt.log', 'controlled report');
    task.note({
      checkOrigin: 'tool',
      scope: { ...scope, expected: 'fail', regression },
      check: {
        id: routes[index]!.command,
        status: 1,
        log,
        inputs: { authority },
        ...(assertion ? { regression } : { diagnostic: unconfirmedPrediction }),
      },
    });
    return log;
  }
  return { task, scope, routes, prediction, observe };
}

test('Testing can correct the optional route for one prediction without crediting a failed run', async (t) => {
  const { task, scope, routes, prediction, observe } = predictionFixture(t);
  const failed = observe(0);
  observe(1, 'different');
  assert.equal(task.pendingCheck(scope)?.log, failed);
  observe(1, prediction.assertion);
  assert.equal(task.pendingCheck(scope), undefined);
  assert.deepEqual(
    task.capture.inspectVerification(scope.owner, 'implementation').grants.shell.verification,
    routes.map((r) => r.command),
  );
  assert.equal(readFileSync(failed, 'utf8'), 'controlled report');
});

test('Ordinary alternatives without adoption leave the original prediction pending', (t) => {
  const { task, scope, observe, prediction } = predictionFixture(t, false);
  const failed = observe(0);
  observe(1, prediction.assertion);
  assert.equal(task.pendingCheck(scope)?.log, failed);
});

for (const supervised of [true, false])
  test(`Only a confirmed alternate after approval retires an old prediction (supervised=${supervised})`, (t) => {
    const { task, scope, observe, prediction } = predictionFixture(t, supervised);
    const revision = task.capture.source.revision;
    const failed = observe(0, undefined, 'previous');
    const unresolved = () => assert.equal(task.pendingCheck(scope)?.log, failed);
    observe(1, prediction.assertion);
    unresolved();
    const id = 'binding';
    const receipt = task.store('review.json', 'approval');
    task.note({ architectureDecision: { id, action: 'approve', receipt } });
    task.note({ architectureAdoption: { id, before: 'previous', revision, receipt } });
    unresolved();
    observe(1, 'unrelated assertion');
    unresolved();
    observe(1, prediction.assertion);
    assert.equal(task.pendingCheck(scope), undefined);
    assert.equal(readFileSync(failed, 'utf8'), 'controlled report');
  });

for (const changed of ['none', 'revision', 'image', 'execution', 'receipt', 'deployment'] as const)
  test(`Steward receives only current Host runner evidence (changed ${changed})`, async (t) => {
    const fixture = new TestingRewindFixture(t);
    const { task } = fixture;
    const { observed, binding } = probeFixture(fixture, t, changed === 'deployment');
    task.note({
      commandAvailability:
        changed === 'none' || changed === 'deployment'
          ? observed
          : { ...observed, [changed]: 'stale' },
    });
    const result = (await fixture.context()).runnerAvailability;
    if (changed !== 'none') assert.equal(result, undefined);
    else
      assert.deepEqual(result, {
        ...observed,
        bindings: [binding],
        purpose: 'Provisioning only. Check results remain required.',
      });
  });

function probeFixture(fixture: TestingRewindFixture, t: TestContext, missing: boolean) {
  const { task } = fixture;
  const image = 'sha256:' + '1'.repeat(64);
  task.config.runtime = { image, base: image };
  task.config.testStackSocket = '/private/runner';
  const binding = {
    owner: 'owner',
    activity: 'testing',
    mode: 'regression',
    command: 'npm test -- owner',
  };
  const unrelated = { ...binding, owner: 'other' };
  const old = process.env.ARC_HOST_SUPERVISED_CHECKS;
  t.after(() => {
    if (old === undefined) delete process.env.ARC_HOST_SUPERVISED_CHECKS;
    else process.env.ARC_HOST_SUPERVISED_CHECKS = old;
  });
  process.env.ARC_HOST_SUPERVISED_CHECKS = JSON.stringify(missing ? [] : [binding, unrelated]);
  const observed = {
    revision: task.capture.source.revision,
    execution: task.taskID,
    receipt: 'receipt',
    image,
    bindings: [binding, unrelated],
  };
  Object.defineProperty(task.journal, 'stagingReceipt', { value: 'receipt' });
  return { observed, binding };
}

test('an independent assignment cannot inherit or clear an earlier failure on the same route', (t) => {
  const { task, scope, observe, prediction } = predictionFixture(t);
  const milestones = [
    rewindMilestone,
    { ...rewindMilestone, id: 'shipment', criteria: [{ id: 'ship', description: 'Dispatch' }] },
  ];
  task.record({
    plan: { focus: { purpose: 'test', objectives: [], constraints: [] }, milestones },
  });
  const move = (completed: number) => task.record({ position: { completed, activities: {} } });
  const failed = observe(0);
  move(1);
  assert.equal(task.pendingCheck(scope), undefined);
  observe(0, prediction.assertion);
  move(0);
  assert.equal(task.pendingCheck(scope)?.log, failed);
  observe(1, prediction.assertion);
  assert.equal(task.pendingCheck(scope), undefined);
  move(1);
  assert.equal(task.pendingCheck(scope), undefined);
});

test('a confirmed route retirement survives a later adoption, but never clears a new failure', (t) => {
  const { task, scope, observe, prediction } = predictionFixture(t);
  observe(0);
  observe(1, prediction.assertion);
  assert.equal(task.pendingCheck(scope), undefined);
  const before = task.capture.source.revision;
  const revision = 'successor';
  task.note({ architectureAdoption: { id: 'another', before, revision, receipt: 'next' } });
  task.capture = { ...task.capture, source: { ...task.capture.source, revision } };
  assert.equal(task.pendingCheck(scope), undefined);
  assert.equal(observe(0), task.pendingCheck(scope)?.log);
});
