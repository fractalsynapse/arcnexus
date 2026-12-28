import assert from 'node:assert/strict';
import test from 'node:test';
import { Workflow, type TaskEvent } from '../../src/index.js';
import { milestone, SupplierTask } from '../fixtures/supplier-task.js';
export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

function pause() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, ready };
}

function concurrent(decrease = false) {
  const task = new SupplierTask('correction');
  const events: TaskEvent[] = [];
  const started: string[] = [];
  const first = pause(),
    finish = pause(),
    limit = pause();
  bind(task, events, limit, decrease);
  task.agent.execute = async (_s, node) => {
    started.push(node.id);
    if (node.id === 'invoice') {
      first.release();
      await finish.ready;
    }
    return { kind: 'completed', evidence: [] };
  };
  return { task, events, started, first, finish, limit };
}

test('WFL-16 raising the live limit admits independent work and exposes a satisfied edge before the first node returns', async () => {
  const { task, events, started, first, limit, finish } = concurrent();
  const run = task.run();
  await first.ready;
  assert.deepEqual(started, ['invoice']);
  limit.release();
  await new Promise<void>((r) => setImmediate(r));
  const inFlight = started.slice();
  const position = events.findLast((e) => 'position' in e)?.position;
  finish.release();
  const result = await run;
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.deepEqual(inFlight, ['invoice', 'ledger', 'proof']);
  assert.deepEqual(position?.accepted, ['ledger', 'proof']);
  assert.equal(position?.completed, 0);
  assert.deepEqual(
    events.flatMap((e) =>
      'milestoneClosed' in e && e.milestoneClosed ? [e.milestoneClosed.id] : [],
    ),
    ['ledger', 'proof', 'invoice'],
  );
});

test('WFL-16 restore keeps an accepted sibling and dependent while the first node is incomplete', async () => {
  const { task, events, started, first, limit, finish } = concurrent();
  const run = task.run();
  await first.ready;
  limit.release();
  await new Promise<void>((r) => setImmediate(r));
  const saved = structuredClone(events);
  finish.release();
  await run;
  started.length = 0;
  events.splice(0, events.length, ...saved);
  const result = await task.run();
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  assert.deepEqual(started, ['invoice']);
});

test('a sibling position cannot hide a durable activity completion during worker loss', async () => {
  const { task, events, started, first, limit, finish } = concurrent();
  const run = task.run();
  await first.ready;
  events.push({
    activation: {
      owner: 'owner',
      milestone: 'invoice',
      step: 'implementation',
      index: milestone('invoice', 'owner', ['implementation']).steps.findIndex(
        (s) => s.activity === 'implementation',
      ),
      outcome: { kind: 'completed', evidence: ['persisted'] },
    },
  });
  limit.release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const saved = structuredClone(events);
  finish.release();
  await run;
  started.length = 0;
  events.splice(0, events.length, ...saved);
  const result = await task.run();
  assert.equal(result.kind, 'merged');
  assert.deepEqual(started, []);
});

test('a lower project limit drains active work before admitting a newly ready child', async () => {
  const { task, started, first, finish, limit } = concurrent(true);
  const second = pause(),
    resume = pause();
  const execute = task.agent.execute;
  task.agent.execute = async (...args) => {
    const result = await execute(...args);
    if (args[1].id === 'ledger') {
      second.release();
      await resume.ready;
    }
    return result;
  };
  const run = task.run();
  await Promise.all([first.ready, second.ready]);
  limit.release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  resume.release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const inFlight = started.slice();
  finish.release();
  assert.equal((await run).kind, 'merged');
  assert.deepEqual(inFlight, ['invoice', 'ledger']);
  assert.deepEqual(started, ['invoice', 'ledger', 'proof']);
});

function bind(
  task: SupplierTask,
  events: TaskEvent[],
  limit: ReturnType<typeof pause>,
  decrease: boolean,
) {
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    history: () => events,
    record: (event) => events.push(structuredClone(event)),
    async *agentLimits() {
      yield decrease ? 4 : 1;
      await limit.ready;
      yield decrease ? 1 : 4;
    },
  });
  const nodes = [
    milestone('invoice', 'owner', ['implementation']),
    milestone('ledger', 'supplier', ['implementation']),
    { ...milestone('proof', 'supplier', ['implementation']), dependsOn: ['ledger'] },
  ];
  task.direction.plan = async () => ({
    kind: 'plan',
    plan: { ...task.initial, milestones: nodes },
  });
}

test('a new supplier is a real delivery prerequisite even when project concurrency permits both nodes', async () => {
  const task = new SupplierTask('linked');
  const events: TaskEvent[] = [];
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => ({
    ...(await admit(...args)),
    record: (e) => events.push(e),
    history: () => events,
    async *agentLimits() {
      yield events.some((e) => 'supplier' in e) ? 4 : 1;
    },
  });
  const result = await task.run();
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  const revision = events.findLast((e) => 'plan' in e)?.plan;
  assert.deepEqual(revision?.milestones.find((node) => node.id === 'requester')?.dependsOn, [
    'required',
  ]);
});

test('WFL-16 independent work uses an idle agent slot while a sibling verifies', async () => {
  const { task, first, finish, started, limit } = concurrent();
  const { duringVerification } = await import('../../../execution/src/index.js');
  task.agent.execute = async (_session, node) => {
    started.push(node.id);
    if (node.id === 'invoice') {
      const checks = async () => {
        first.release();
        await finish.ready;
      };
      await duringVerification(checks);
    }
    return { kind: 'completed', evidence: [] };
  };
  const run = task.run();
  await first.ready;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const overlap = started.slice();
  finish.release();
  limit.release();
  assert.equal((await run).kind, 'merged');
  assert.deepEqual(overlap, ['invoice', 'ledger', 'proof']);
});

test('a dynamically discovered verification review excludes sibling dispatch until adoption', async () => {
  const { task, started, limit, finish } = concurrent(true);
  const entered = pause();
  const resume = pause();
  const stage = { ...milestone('review-scope', 'supplier', []), catalogPaths: ['profile.yaml'] };
  let approved = false;
  let calls = 0;
  task.agent.verificationPrerequisite = (_, consumer) =>
    !approved && consumer.id === 'invoice' ? { stage, index: 0, expected: 'scope' } : undefined;
  task.agent.approveProtectedChanges = async () => {
    calls++;
    entered.release();
    await resume.ready;
    approved = true;
  };
  const running = task.run();
  await entered.ready;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const pending = { calls, active: started.slice() };
  resume.release();
  finish.release();
  limit.release();
  const outcome = await running;
  assert.deepEqual(pending, { calls: 1, active: [] });
  assert.equal(outcome.kind, 'merged');
});

function sharedResource(task: SupplierTask) {
  const admit = task.execution.admit;
  task.execution.admit = async (...args) => {
    const session = await admit(...args);
    if (!('capture' in session)) return session;
    const components = Object.fromEntries(
      Object.entries(session.capture.components).map(([id, c]) => [
        id,
        { ...c, dependencies: { exclusive: ['books'] } },
      ]),
    );
    return { ...session, capture: { ...session.capture, components } };
  };
}

test('a pending review resumes before a ready sibling can reserve the same resource', async () => {
  const { task, events, finish, limit, started } = concurrent(true);
  sharedResource(task);
  const stage = { ...milestone('review-scope', 'owner', []), catalogPaths: ['catalog.yaml'] };
  task.agent.verificationPrerequisite = (_, m) =>
    m.id === 'ledger' ? { stage, index: 0, expected: 'scope' } : undefined;
  task.agent.approveProtectedChanges = async () => {
    throw Error('interrupt review');
  };
  finish.release();
  limit.release();
  await task.run();
  const review = events.findLast((e) => 'position' in e)?.verificationReview;
  assert.equal(review?.requester, 'ledger');
  // Replay the durable review with both siblings still eligible for the shared resource.
  events.splice(events.findLastIndex((e) => 'plan' in e) + 1, events.length, {
    position: { completed: 0, accepted: [], activities: { ledger: 0 } },
    verificationReview: review,
  });
  started.length = 0;
  task.agent.verificationPrerequisite = () => undefined;
  task.agent.approveProtectedChanges = async () => {
    started.push('review');
  };
  assert.equal((await task.run()).kind, 'merged');
  assert.equal(started[0], 'review');
});

function serviceTask() {
  const task = new SupplierTask('correction');
  const node = milestone('invoice', 'owner', ['implementation']);
  task.direction.plan = async () => ({
    kind: 'plan',
    plan: { ...task.initial, milestones: [node] },
  });
  const events: string[] = [];
  task.agent.execute = async () => {
    events.push('activity');
    return { kind: 'completed', evidence: [] };
  };
  return { task, events, effect: serviceLifetime(task, events) };
}

function serviceLifetime(task: SupplierTask, events: string[]) {
  let active = false;
  const joined = new Set<string>();
  async function effect(name: string) {
    events.push(name);
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (name === 'reflection') assert(active);
    joined.add(name);
  }
  task.delivery.contribution = () => ({
    async run(work) {
      active = true;
      if (!events.length) events.push('ready');
      try {
        return await work();
      } finally {
        active = false;
      }
    },
    async integrate() {
      await effect('integration');
      return { kind: 'integrated', head: 'integrated' };
    },
    async release() {
      assert.deepEqual(joined, new Set(['integration', 'reflection']));
      events.push('release');
    },
  });
  return effect;
}

for (const inbox of [false, true])
  test('engineering environment follows integration and reflection, inbox=' + inbox, async () => {
    const { task, events, effect } = serviceTask();
    const services = Object.assign(task, {
      reflect: async (_s: unknown, _o: unknown, _a: unknown, id?: string) => {
        if (id && inbox) events.push('reflection');
        else if (id) await effect('reflection');
      },
    });
    const result = await new Workflow(services).run(
      {
        directory: '.',
        goal: 'Fix the fixture',
        ...(inbox && { inbox: { owner: 'owner', question: 'Review this scope' } }),
      },
      { progress() {} },
      new AbortController().signal,
    );
    assert.equal(result.kind, 'merged', JSON.stringify(result));
    assert.deepEqual(
      events,
      inbox
        ? ['activity', 'reflection']
        : ['ready', 'activity', 'integration', 'reflection', 'release'],
    );
  });
