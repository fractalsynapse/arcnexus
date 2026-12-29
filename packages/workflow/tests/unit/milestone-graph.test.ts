import assert from 'node:assert/strict';
import test from 'node:test';
import { Workflow, type TaskEvent } from '../../src/index.js';
import { capture, milestone, SupplierTask } from '../fixtures/supplier-task.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

function observed() {
  const task = new SupplierTask('correction');
  const events: TaskEvent[] = [];
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    history: () => events,
    record: (event) => {
      events.push(structuredClone(event));
    },
  });
  return { task, events };
}

test('WFL-16 retains graph lineage, original deliveries and supplier cause across restart', async () => {
  const { task, events } = observed();
  assert.equal((await task.run()).kind, 'merged');
  const plans = events.filter((event) => 'plan' in event);
  const first = plans[0]?.graph;
  const second = plans[1]?.graph;
  assert(first && second);
  assert.deepEqual(first.original, ['accepted', 'requester']);
  assert.deepEqual(second.original, first.original);
  assert.equal(second.previous, first.identity);
  assert.equal(second.version, first.version + 1);
  assert.equal(second.cause.kind, 'supplier');
  assert.deepEqual(second.added, ['required']);
  assert.deepEqual(events.findLast((event) => 'position' in event)?.position.accepted, [
    'accepted',
    'required',
    'requester',
  ]);
  const count = task.calls.length;
  assert.equal((await task.run()).kind, 'merged');
  assert.equal(task.calls.length, count);
});

test('WFL-16 independent ready nodes share neither exclusive resources nor unresolved predecessors', () => {
  const flow = new Workflow();
  const owner = capture.components.owner!;
  const members = Object.fromEntries(
    ['accounting', 'exporter', 'billing', 'shipping'].map((id) => [
      id,
      {
        ...owner,
        id,
        dependencies: { exclusive: id === 'accounting' || id === 'shipping' ? ['books'] : [] },
      },
    ]),
  );
  const scoped = { ...capture, components: members };
  const nodes = Object.keys(members).map((id) => ({
    ...milestone(id, id, ['implementation']),
    dependsOn: id === 'exporter' ? ['billing'] : [],
  }));
  const ready = (done: string[], active: string[], requester?: string) =>
    flow.readyMilestones(scoped, nodes, done, active, requester).map((item) => item.id);
  assert.deepEqual(ready([], []), ['accounting', 'billing']);
  assert.deepEqual(ready([], [], 'shipping'), ['shipping']);
  assert.deepEqual(ready([], ['accounting']), ['billing']);
  assert.deepEqual(ready(['billing'], ['shipping']), ['exporter']);
  assert.deepEqual(ready(['billing', 'accounting'], []), ['exporter', 'shipping']);
  assert.throws(() => ready(['absent'], []), /unknown/i);
  assert.throws(() => ready(['exporter'], []), /predecessor/i);
  assert.throws(() => ready(['shipping'], ['shipping']), /state/i);
});

test('a discontinuous strategy or contradictory accepted state fails before new agent work', async () => {
  for (const corrupt of ['plan', 'parent', 'accepted'] as const) {
    const { task, events } = observed();
    assert.equal((await task.run()).kind, 'merged');
    const calls = task.calls.slice();
    const last = events.findLast((event) => 'plan' in event)!;
    if (corrupt === 'plan') last.plan.focus.purpose = 'silently changed';
    if (corrupt === 'parent') last.graph = { ...last.graph!, previous: 'missing' };
    if (corrupt === 'accepted')
      events.findLast((event) => 'position' in event)!.position.accepted = ['unrelated'];
    const result = await task.run();
    assert.equal(result.kind, 'failed', corrupt);
    assert.deepEqual(task.calls, calls);
  }
});

const minute = 60_000;
function timed(t: import('node:test').TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 27) });
  return clockFixture(t);
}

function clockFixture(t: import('node:test').TestContext) {
  const { task, events } = observed();
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    capture: {
      ...capture,
      project: { ...capture.project, milestoneTiming: { targetMinutes: 15, hardMinutes: 30 } },
    },
  });
  const run = (submittedAt = Date.now()) =>
    new Workflow(task).run(
      { directory: '.', goal: 'Unseen reconciliation' },
      { progress() {}, submittedAt },
      t.signal,
    );
  return { task, events, run };
}
test('WFL-16 time consumed before admission stops the attempt before Director activation', async (t) => {
  const { task, run } = timed(t);
  let entered = false;
  const plan = task.direction.plan;
  task.direction.plan = async (...args) => {
    entered = true;
    return plan(...args);
  };
  const result = await run(Date.now() - 30 * minute);
  assert.equal(result.kind, 'failed');
  assert(!entered);
  assert.equal(task.calls.length, 0);
});

test('WFL-16 a supplier and worker recovery cannot renew the suspended requester clock', async (t) => {
  const { task, run, events } = timed(t);
  const execute = task.agent.execute;
  task.agent.execute = async (...args) => {
    if (args[1].id === 'required') {
      t.mock.timers.tick(30 * minute);
      assert(args[3].aborted);
    }
    return execute(...args);
  };
  const result = await run();
  assert(result.kind === 'failed' && result.reason.includes('requester'), JSON.stringify(result));
  const count = task.calls.length;
  assert.equal((await run()).kind, 'failed');
  assert.equal(task.calls.length, count);
  assert.equal(
    events.filter((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'expired').length,
    1,
  );
});

test('WFL-16 account for queue time and include non-agent delivery in the last lifetime', async (t) => {
  const { task, run, events } = timed(t);
  const execute = task.agent.execute;
  task.agent.execute = async (...args) => {
    if (args[1].id === 'accepted' && args[2] === 'implementation') t.mock.timers.tick(16 * minute);
    return execute(...args);
  };
  const integrate = task.delivery.integrate;
  task.delivery.integrate = async (...args) => {
    t.mock.timers.tick(30 * minute);
    return integrate(...args);
  };
  const outcome = await run();
  assert.equal(outcome.kind, 'failed');
  const costs = events.flatMap((e) => ('milestoneTiming' in e ? [e.milestoneTiming] : []));
  assert.equal(
    costs.find((e) => e.phase === 'accepted' && e.node === 'accepted')?.overTarget,
    true,
  );
  assert.equal(
    costs.find((e) => e.phase === 'dispatched' && e.node === 'requester')?.queuedMs,
    16 * minute,
  );
  assert.equal(costs.at(-1)?.phase, 'expired');
});

test('WFL-16 an interrupted active milestone keeps its original deadline across a worker gap', async (t) => {
  const { task, run, events } = timed(t);
  const execute = task.agent.execute;
  let failed = false;
  task.agent.execute = async (...args) => {
    if (!failed) {
      failed = true;
      t.mock.timers.tick(15 * minute);
      throw Error('worker offline');
    }
    return execute(...args);
  };
  const initial = await run();
  assert(initial.kind === 'failed' && initial.reason.includes('worker offline'));
  t.mock.timers.tick(15 * minute);
  const resumed = await run();
  assert(resumed.kind === 'failed' && resumed.reason.includes('accepted'), JSON.stringify(resumed));
  assert.equal(task.calls.length, 0);
  assert.equal(
    events.filter((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'submitted').length,
    1,
  );
});

test('WFL-16 a rewind to an accepted owner cannot renew its elapsed lifetime', async (t) => {
  const { task, events, run } = timed(t);
  assert.equal((await run()).kind, 'merged');
  const accepted = events.findIndex(
    (e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'accepted',
  );
  assert(accepted > 0);
  events.splice(accepted + 1, events.length, {
    position: { completed: 0, accepted: [], activities: {} },
  });
  const count = task.calls.length;
  t.mock.timers.tick(30 * minute);
  const result = await run();
  assert(result.kind === 'failed' && result.reason.includes('deadline'), JSON.stringify(result));
  assert.equal(task.calls.length, count);
});

test('WFL-15 a directly admitted Run creates its task branch before Director strategy', async () => {
  const { task } = observed();
  const order: string[] = [];
  task.direction.track = async () => {
    order.push('acquire issue');
    return '638';
  };
  task.execution.prepare = async (_session, issue) => {
    order.push('branch ' + issue);
  };
  const plan = task.direction.plan;
  task.direction.plan = async (...args) => {
    order.push('director');
    return plan(...args);
  };
  assert.equal((await task.run()).kind, 'merged');
  assert.deepEqual(order, ['acquire issue', 'branch 638', 'director']);
});

function assignRequester(task: SupplierTask) {
  const node = task.initial.milestones.find((n) => n.id === 'requester')!;
  node.intent = 'Deliver and independently check the quoted price.';
  node.dependsOn = [];
  node.steps = node.steps.filter((s) => !s.inapplicable);
}

function scopedTask(diagnostic?: string) {
  const { task, events } = observed();
  if (diagnostic) assignRequester(task);
  const trace: string[] = [];
  let current: string | undefined;
  task.delivery.contribution = (_session, node) => ({
    deliveryConflict:
      node.id === 'requester' && trace.includes('integrate required') ? diagnostic : undefined,
    async run(work) {
      try {
        trace.push('run ' + node.id);
        current = node.id;
        return await work();
      } finally {
        current = undefined;
      }
    },
    async integrate() {
      trace.push('integrate ' + node.id);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert(trace.includes('reflect ' + node.id));
      return { kind: 'integrated', head: node.id };
    },
  });
  const reflect = async (_s: unknown, _o: unknown, _signal: unknown, id?: string) => {
    assert.equal(current, id);
    trace.push('reflect ' + id);
  };
  return { workflow: new Workflow({ ...task, reflect }), events, trace };
}

test('WFL-15 supplier waits retain scoped work, integration and Reflection precede acceptance', async () => {
  const { workflow, events, trace } = scopedTask();
  const outcome = await workflow.run(
    { directory: '.', goal: 'Fix the fixture' },
    { progress() {} },
    new AbortController().signal,
  );
  assert.equal(outcome.kind, 'merged');
  assert.deepEqual(
    trace.filter((t) => t.startsWith('integrate')),
    ['integrate accepted', 'integrate required', 'integrate requester'],
  );
  assert.equal(trace.filter((entry) => entry === 'run requester').length, 3);
  assert.equal(events.filter((e) => 'milestoneClosed' in e).length, 3);
});

test('WFL-16 conflict on supplier return first records one repair for the original self-review', async (t) => {
  const reason = 'accounting supplied an intersecting change';
  const { workflow, events } = scopedTask(reason);
  const outcome = await workflow.run(
    { directory: '.', goal: 'Fix the fixture' },
    { progress() {} },
    t.signal,
  );
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  const repairs = events.flatMap((e) => ('position' in e && e.repair ? [e.repair] : []));
  assert.deepEqual(
    repairs.map((r) => [r.milestone, r.activity, r.reason]),
    [['requester', 'review', reason]],
  );
});

test('WFL-16 a fresh session recovers each durable boundary of a timed supplier sequence', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 27) });
  const intact = timedSupplier(t);
  assert.equal((await intact.run()).kind, 'merged');
  const baseline = lifecycle(intact.events);
  assert.deepEqual(baseline.closed, ['accepted', 'required', 'requester']);
  assert.deepEqual(baseline.order, ['accepted', 'requester', 'required']);
  for (const [index, frame] of intact.events.entries()) {
    if ('milestoneTiming' in frame && frame.milestoneTiming.phase === 'delivered') continue;
    const prefix = structuredClone(intact.events.slice(0, index + 1));
    const original = lifecycle(prefix).dispatch;
    const retry = timedSupplier(t, prefix);
    t.mock.timers.tick(1);
    const context = 'recovery after ' + index;
    assert.equal((await retry.run()).kind, 'merged', context);
    const { closed, order, dispatch } = lifecycle(retry.events);
    assert.deepEqual(closed, baseline.closed, context);
    assert.deepEqual(order, baseline.order, context);
    assert.deepEqual(dispatch.slice(0, original.length), original, context);
  }
});

function lifecycle(events: TaskEvent[]) {
  const dispatch = events.flatMap((e) =>
    'milestoneTiming' in e && e.milestoneTiming.phase === 'dispatched' ? [e.milestoneTiming] : [],
  );
  return {
    closed: events.flatMap((e) =>
      'milestoneClosed' in e && e.milestoneClosed ? [e.milestoneClosed.id] : [],
    ),
    dispatch,
    order: dispatch.map((d) => d.node),
  };
}

function timedSupplier(t: import('node:test').TestContext, history: TaskEvent[] = []) {
  const fixture = clockFixture(t);
  const { task, events } = fixture;
  assignRequester(task);
  events.push(...history);
  // The scripted requester sees the supplier's completed activity even before joint closure.
  if (events.some((e) => 'position' in e && e.position.activities.required !== undefined))
    task.calls.push('required/implementation');
  return fixture;
}

test('WFL-16 a linked build supplier waits for the explicit requester handoff even with free slots', () => {
  const flow = new Workflow();
  const first = milestone('customer', 'owner', ['implementation']),
    supplier = {
      ...milestone('resource', 'supplier', ['implementation']),
      checkpointFrom: first.id,
    };
  assert.deepEqual(flow.readyMilestones(capture, [first, supplier], [], []), [first]);
  assert.deepEqual(flow.readyMilestones(capture, [first, supplier], [], [first.id]), []);
  const waiting = { ...first, dependsOn: [supplier.id] };
  assert.deepEqual(flow.readyMilestones(capture, [waiting, supplier], [], []), [supplier]);
  const consumer = { ...first, id: 'independent-consumer', dependsOn: [supplier.id] };
  const graph = [waiting, supplier, consumer];
  assert.deepEqual(flow.readyMilestones(capture, graph, [supplier.id], []), [waiting]);
  assert.deepEqual(flow.readyMilestones(capture, graph, [supplier.id, first.id], []), [consumer]);
});

test('WFL-16 a historical timeout cannot suppress Reflection after a verified new trial', async (t) => {
  const { task, run, events } = timed(t);
  const admit = task.execution.admit;
  const clock = { at: 1, startedAt: 1, target: 900001, deadline: 1800001 };
  const node = 'accepted';
  events.push(
    { milestoneTiming: { ...clock, phase: 'submitted' } },
    { milestoneTiming: { ...clock, node, phase: 'dispatched' } },
    { milestoneTiming: { ...clock, node, at: clock.deadline, phase: 'expired' } },
  );
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    isolatedTrial: async () => ({
      node,
      evidence: 'retained',
      priorDeadline: clock.deadline,
      startedAt: Date.now(),
    }),
  });
  const reflections: string[] = [];
  Object.assign(task, {
    reflect: async (_: unknown, outcome: string) => {
      reflections.push(outcome);
    },
  });
  const result = await run();
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert(reflections.includes('merged'), JSON.stringify(reflections));
});

function openingEscalation(task: SupplierTask) {
  return {
    milestone: 'accepted',
    owner: 'owner',
    step: 'implementation',
    index: task.initial.milestones[0]!.steps.findIndex((s) => s.activity === 'implementation'),
    outcome: {
      kind: 'escalation',
      reason: 'unavailable evidence',
      question: 'Resume?',
      criteria: [],
      evidence: [],
    },
  } as const;
}

async function answeredTask(t: import('node:test').TestContext) {
  const fixture = timed(t);
  const { task, run, events } = fixture;
  assert.equal((await run()).kind, 'merged');
  const index =
    events.findIndex((e) => 'milestoneTiming' in e && e.milestoneTiming.phase === 'dispatched') + 1;
  assert(index);
  const activation = openingEscalation(task);
  events.splice(index, events.length, { activation });
  task.calls.length = 0;
  t.mock.timers.tick(1);
  const trial = { node: activation.milestone, evidence: 'answer', startedAt: Date.now() };
  events.push({
    milestoneTiming: {
      ...trial,
      phase: 'trial',
      at: trial.startedAt,
      target: Date.now() + 15 * minute,
      deadline: Date.now() + 30 * minute,
    },
  });
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    isolatedTrial: async () => ({ ...trial, answer: { ordinal: 1, activation } }),
  });
  return fixture;
}

test('WFL-16 a retained trial resumes its exact activity and remains subject to independent rejection', async (t) => {
  const { task, run, events } = await answeredTask(t);
  const assemble = task.execution.assemble;
  task.execution.assemble = async (...args) => {
    task.calls.push('assemble');
    return assemble(...args);
  };
  task.verification.assess = async (_session, _plan, candidate) => {
    task.calls.push('review');
    return {
      kind: 'rejected',
      candidate: candidate.digest,
      findings: [
        { owner: 'owner', criterion: 'accepted', reason: 'Missing record', evidence: ['record'] },
      ],
    };
  };
  const delivery = t.mock.method(task.delivery, 'integrate');
  const result = await run();
  assert.equal(delivery.mock.callCount(), 0);
  assert.equal(task.calls[0], 'accepted/implementation', JSON.stringify(result));
  assert(task.calls.includes('assemble') && task.calls.includes('review'), JSON.stringify(result));
  assert(events.some((e) => 'verdict' in e && e.verdict.kind === 'rejected'));
  assert.notEqual(result.kind, 'merged');
});
