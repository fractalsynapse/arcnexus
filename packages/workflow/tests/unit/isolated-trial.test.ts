import assert from 'node:assert/strict';
import test from 'node:test';
import { restorePosition } from '../../src/activity-repair.js';
import type { TaskEvent, TaskSession } from '../../src/index.js';
import { MilestoneTimers } from '../../src/milestone-timing.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;
const policy = { targetMinutes: 15, hardMinutes: 30 };

function stopped() {
  const events: TaskEvent[] = [];
  const session = {
    history: () => events,
    record: (event: TaskEvent) => events.push(event),
  } as unknown as TaskSession;
  const clock = { at: 1, startedAt: 1, target: 900001, deadline: 1800001 };
  session.record({ milestoneTiming: { ...clock, phase: 'submitted' } });
  session.record({ milestoneTiming: { ...clock, phase: 'dispatched', node: 'printing' } });
  return { session, events };
}

test('WFL-16 one explicit trial on a stopped snapshot keeps its clock across duplicate operator delivery', (t) => {
  const { session, events } = stopped();
  const trial = { node: 'printing', evidence: 'operator-evidence', startedAt: Date.now() };
  const start = () => new MilestoneTimers(session, policy, 0, t.signal, trial);
  start();
  const accepted = start().accept(trial.node, false);
  assert.equal(accepted.deadline, trial.startedAt + 1800000);
  assert.equal(events.length, 3);
  assert.equal(
    events[0] && 'milestoneTiming' in events[0] && events[0].milestoneTiming.deadline,
    1800001,
  );
});

test('WFL-16 a repair or a different node cannot revive an expired attempt', async (t) => {
  const { session } = stopped();
  const result = await new MilestoneTimers(session, policy, 0, t.signal).guard(() => assert.fail());
  assert.equal(result.kind, 'failed');
  for (const node of ['printing', 'other'])
    assert.throws(
      () =>
        new MilestoneTimers(session, policy, 0, t.signal, {
          node,
          evidence: 'ref',
          startedAt: Date.now(),
        }),
      /Invalid isolated/,
    );
});

test('WFL-15 a later interruption cannot resurrect a resolved provisioning request', () => {
  const activation = {
    milestone: 'printing',
    owner: 'press',
    index: 1,
    step: 'testing',
    outcome: {
      kind: 'supplier',
      owner: 'assets',
      milestone: 'archive',
      criterion: 'format',
      question: 'Is it available?',
      reason: 'Need the retained input',
      evidence: [],
    },
  } as const;
  const supplier = { activation };
  const replay = (ordinal: number) => {
    const events = [
      supplier,
      { capabilityResolution: { activation: structuredClone(activation), ordinal } },
      structuredClone(supplier),
    ] satisfies TaskEvent[];
    return restorePosition(events, new Map(), new Set()).pending.filter((e) => 'activation' in e);
  };
  const pending = replay(1);
  assert.equal(pending.length, 1);
  assert.notEqual(pending[0], supplier);
  assert.equal(replay(2).length, 2);
});

function stoppedEscalation() {
  return {
    milestone: 'printing',
    owner: 'press',
    index: 1,
    step: 'testing',
    outcome: {
      kind: 'escalation',
      reason: 'Investigative result',
      question: 'Can this continue?',
      criteria: ['format'],
      evidence: [],
    },
  } as const;
}

test('WFL-16 only a verified trial disposition retires the stopped escalation, without advancing Testing', (t) => {
  const activation = stoppedEscalation();
  const trial = { node: 'printing', startedAt: Date.now(), evidence: 'operator-ack' } as const;
  const probe = { ordinal: 1, activation, log: 'observation' };
  const answer = { ordinal: 1, activation };
  const pending = (clock: typeof trial & { probe?: typeof probe; answer?: typeof answer }) => {
    const { session, events } = stopped();
    session.record({ activation });
    const open = (startedAt: number) =>
      new MilestoneTimers(session, policy, 0, t.signal, { ...clock, startedAt });
    assert.throws(() => open(1), /Invalid isolated/);
    assert.equal(
      restorePosition(events, new Map(), new Set()).pending.filter((e) => 'activation' in e).length,
      1,
    );
    open(clock.startedAt);
    new MilestoneTimers(session, policy, 0, t.signal);
    return restorePosition(events, new Map(), new Set()).pending.filter((e) => 'activation' in e);
  };
  assert.equal(pending(trial).length, 1);
  assert.equal(pending({ ...trial, answer: { ...answer, ordinal: 2 } }).length, 1);
  assert.equal(pending({ ...trial, answer }).length, 0);
  assert.equal(pending({ ...trial, probe }).length, 0);
});

test('WFL-16 an independent trial matches one exact expiry and does not renew on worker loss', async (t) => {
  const { session, events } = stopped();
  t.mock.timers.enable({ apis: ['Date'], now: policy.hardMinutes * 60_000 + 1 });
  await new MilestoneTimers(session, policy, 0, t.signal).guard(() => assert.fail());
  t.mock.timers.tick(1);
  const trial = {
    node: 'printing',
    evidence: 'approved-expiry',
    startedAt: Date.now(),
    priorDeadline: 1800001,
  };
  const open = (value = trial) => new MilestoneTimers(session, policy, 0, t.signal, value);
  assert.throws(() => open({ ...trial, priorDeadline: 1 }));
  open();
  const resumed = open({ ...trial, startedAt: trial.startedAt + 1 });
  assert.equal(resumed.accept('printing', false).deadline, trial.startedAt + 1800000);
  assert.equal(
    events.filter((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'expired').length,
    1,
  );
});

test('WFL-16 replay binds a stopped answer to its previous trial without renewing the clock', (t) => {
  const { session, events } = stopped();
  const activation = stoppedEscalation();
  session.record({ activation });
  const trial = {
    node: String(activation.milestone),
    evidence: 'first-answer',
    startedAt: Date.now(),
  };
  new MilestoneTimers(session, policy, 0, t.signal, trial);
  const count = events.length;
  const answer = { ordinal: 1, activation };
  const resume = (input = trial) =>
    new MilestoneTimers(session, policy, 0, t.signal, { ...input, answer });
  const pending = () =>
    restorePosition(events, new Map(), new Set()).pending.filter((e) => 'activation' in e);
  assert.throws(() => resume({ ...trial, startedAt: trial.startedAt + 1 }), /Mismatched/);
  assert.throws(() => resume({ ...trial, node: 'foreign' }), /Mismatched/);
  assert.equal(pending().length, 1);
  resume();
  assert.equal(pending().length, 0);
  assert.equal(resume().accept(trial.node, false).deadline, trial.startedAt + 1800000);
  assert.equal(
    events.filter((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'trial').length,
    1,
  );
  assert.equal(events.slice(count).filter((e) => !('milestoneTiming' in e)).length, 1);
});
