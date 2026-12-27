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
  const ready = (done: string[], active: string[]) =>
    flow.readyMilestones(scoped, nodes, done, active).map((item) => item.id);
  assert.deepEqual(ready([], []), ['accounting', 'billing']);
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
