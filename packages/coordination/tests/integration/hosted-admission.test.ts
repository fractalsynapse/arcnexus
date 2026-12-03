import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import { Journal, WorkflowRequests } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'scoped Plan admission preserves an unfinished Refine receipt across clients',
  { skip: !url },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    initialize(sqlite, project);
    await setup.cutover(directory, project);
    const caller = { remote: project, principal: 'operator' };
    const background = randomUUID();
    const focused = randomUUID();
    const request = { command: 'task_plan', objective: 'Assess the scoped objective' };
    const requests = new WorkflowRequests(database);
    const refine = await requests.submit(
      caller,
      background,
      { command: 'refine', rounds: '1' },
      'refine-revision',
    );
    const peer = await connect();
    t.after(() => peer.end());
    const admitted = await new WorkflowRequests(peer).submit(
      caller,
      focused,
      request,
      'plan-revision',
    );
    assert.equal(admitted.id, focused);
    assert.equal(admitted.state, 'queued');
    assert.notEqual(admitted.id, refine.id);
    await verifyRetained(caller, background, focused, request, refine);
  },
);

function initialize(sqlite: Awaited<ReturnType<typeof fixture>>['sqlite'], project: string) {
  const seed = sqlite.admit(project, 'Initialize admission regression');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
}

async function verifyRetained(
  caller: Parameters<WorkflowRequests['submit']>[0],
  background: string,
  focused: string,
  request: unknown,
  refine: Awaited<ReturnType<WorkflowRequests['submit']>>,
) {
  const reopened = await connect();
  try {
    const requests = new WorkflowRequests(reopened);
    assert.deepEqual(await requests.read(caller, background), refine);
    const plan = await requests.read(caller, focused);
    assert.deepEqual(plan.request, request);
    assert.equal(plan.revision, 'plan-revision');
    assert.equal(plan.state, 'queued');
    assert.deepEqual(await requests.submit(caller, focused, request, 'plan-revision'), plan);
    assert.deepEqual(
      (await requests.list(caller)).map(({ id }) => id),
      [focused, background],
    );
  } finally {
    await reopened.end();
  }
}

test(
  'focused receipts precede background work and retain FIFO after reconnect',
  { skip: !url },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    initialize(sqlite, project);
    await setup.cutover(directory, project);
    const caller = { remote: project, principal: 'operator' };
    const requests = new WorkflowRequests(database);
    const inputs = [
      { command: 'refine', rounds: '2' },
      { command: 'task_run' },
      { command: 'task_plan', objective: 'First focused objective' },
      { command: 'task_run', goal: 'Second focused objective' },
    ];
    const receipts = [];
    for (const input of inputs) {
      receipts.push(await requests.submit(caller, randomUUID(), input, 'revision'));
    }
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = new WorkflowRequests(peer);
    assert.deepEqual(
      (await reopened.loadAssignments(project)).map(({ id }) => id),
      [receipts[2]!.id, receipts[3]!.id, receipts[0]!.id, receipts[1]!.id],
      'Canonical launch order must prioritize focused inputs, then FIFO within each class',
    );
    for (const [index, receipt] of receipts.entries()) {
      assert.deepEqual((await reopened.read(caller, receipt.id)).request, inputs[index]);
    }
  },
);
