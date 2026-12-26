import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  type Coordination,
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
} from '../../../../packages/coordination/src/index.js';
import { connect, fixture, url } from '../fixtures/hosted-coordination.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

test(
  'explicit hosted runs admit different goals and refuse incompatible or duplicate work',
  { skip: !url },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    initialize(sqlite, project);
    await setup.cutover(directory, project);
    const peer = await connect();
    t.after(() => peer.end());
    const first = new WorkflowRequests(database);
    const second = new WorkflowRequests(peer);
    const caller = { remote: project, principal: 'operator' };
    const left = randomUUID();
    const right = randomUUID();
    const task = (goal: string) => ({ command: 'task_run', goal });
    await Promise.all([
      first.submit(caller, left, task('Left goal'), 'revision'),
      second.submit(caller, right, task('Right goal'), 'revision'),
    ]);
    assert.equal((await first.submit(caller, left, task('Left goal'), 'revision')).id, left);
    await assert.rejects(
      second.submit(caller, randomUUID(), task('Left goal'), 'revision'),
      /busy/,
    );
    await assert.rejects(
      second.submit(caller, randomUUID(), { command: 'task_plan' }, 'revision'),
      /busy/,
    );
    await rejectUnscopedClaim(database, right);
    assert.equal((await first.read(caller, right)).state, 'queued');
    await verifyParallelJournals(first, second, project, left, right);
  },
);

async function rejectUnscopedClaim(database: Awaited<ReturnType<typeof connect>>, id: string) {
  await assert.rejects(
    database.query(
      "UPDATE arcnexus_coordination.workflow_requests SET state='running',worker='old-worker' WHERE id=$1",
      [id],
    ),
    /require an exact Host assignment/,
  );
}

async function claimTask(
  requests: WorkflowRequests,
  project: string,
  receipt: string,
  goal: string,
) {
  const owner = { remote: project, request: receipt, worker: receipt, revision: 'revision' };
  assert.equal((await requests.claim(owner))?.id, receipt);
  const coordination = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: receipt,
    connectionString: url!,
  });
  const journal = coordination.admit(project, goal, true, 'hosted:' + receipt);
  assert(journal instanceof Journal);
  const caller = { remote: project, principal: 'operator' };
  assert.equal((await requests.read(caller, receipt)).execution, journal.taskID);
  return { owner, journal, coordination };
}

async function verifyParallelJournals(
  first: WorkflowRequests,
  second: WorkflowRequests,
  project: string,
  left: string,
  right: string,
) {
  const a = await claimTask(first, project, left, 'Left goal');
  const b = await claimTask(second, project, right, 'Right goal');
  try {
    verifyRounds(a.coordination, b.coordination, project);
    a.journal.record({ message: 'left observation' });
    b.journal.record({ message: 'right observation' });
    assert.notEqual(a.journal.taskID, b.journal.taskID);
    await verifyStagingFence(a.journal, b.journal);
    a.journal.close();
    assert.equal(await first.recover(a.owner, () => true), true);
    b.journal.record({ message: 'right still active' });
    assert.equal(await second.cancelled(b.owner, right), false);
    b.journal.finish({ kind: 'satisfied' });
    await second.settle(b.owner, right, { kind: 'satisfied' });
  } finally {
    a.journal.close();
    b.journal.close();
  }
}

async function verifyStagingFence(first: Journal, second: Journal) {
  let complete!: () => void;
  const wait = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let ready!: () => void;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const effect = first.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, false);
    await lease.begin();
    ready();
    await wait;
  });
  await started;
  const sibling = assert.rejects(
    second.withStagingIntegration(async () => assert.fail('Sibling entered the staging fence')),
    /needs reconciliation/,
  );
  complete();
  await effect;
  await sibling;
  await first.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, true);
    await lease.resolved();
  });
  await second.withStagingIntegration(async (lease) => assert.equal(lease.pending, false));
}

function initialize(sqlite: Coordination, project: string) {
  const native = sqlite.admit(project, 'Initialize test project');
  assert(native instanceof Journal);
  native.finish({ kind: 'satisfied' });
  native.close();
}

test(
  'two waiting hosted tasks keep their answers isolated and rotate the compatibility view',
  { skip: !url },
  async (t) => {
    const { requests, caller } = await waitingProject(t);
    const a = await waitingTask(requests, caller, 'First goal');
    const b = await waitingTask(requests, caller, 'Second goal');
    assert.equal((await requests.current(caller))?.id, b.id);
    await assert.rejects(requests.answer(caller, a.id, b.id, 'for B'), /no longer open/);
    assert.equal((await requests.answer(caller, a.id, a.id, 'for A')).state, 'queued');
    assert.equal((await requests.read(caller, b.id)).gate?.id, b.id);
    assert.equal((await requests.claim(a))?.reply, 'for A');
    await requests.cancel(caller, b.id);
    assert.equal((await requests.current(caller))?.id, a.id);
    assert.equal(await requests.cancelled(a, a.id), false);
    await requests.settle(a, a.id, { kind: 'satisfied' });
  },
);

async function waitingTask(
  requests: WorkflowRequests,
  caller: Parameters<WorkflowRequests['submit']>[0],
  goal: string,
) {
  const id = randomUUID();
  const owner = { id, request: id, remote: caller.remote, worker: id, revision: 'revision' };
  await requests.submit(caller, id, { command: 'task_run', goal }, owner.revision);
  assert.equal((await requests.claim(owner))?.id, id);
  await requests.settle(owner, id, { kind: 'blocked' }, { id, question: goal });
  return owner;
}

test(
  'a reopened architecture gate redelivers only the immutable reply',
  { skip: !url },
  async (t) => {
    const { requests, caller } = await waitingProject(t);
    const owner = await waitingTask(requests, caller, 'Review');
    const { id } = owner;
    await requests.answer(caller, id, id, 'Start');
    assert(await requests.claim(owner));
    const gate = {
      id: 'a'.repeat(64),
      question: 'Review',
      review: { kind: 'architecture' as const, id: 'b'.repeat(64), baseline: 'c'.repeat(40) },
    };
    const reply = JSON.stringify({
      id: gate.review.id,
      baseline: gate.review.baseline,
      action: 'revise',
      feedback: 'Keep checks',
    });
    const answer = (value: string) => requests.answer(caller, id, gate.id, value);
    for (const attempt of ['initial', 'reopened']) {
      await requests.settle(owner, id, { kind: 'blocked' }, gate);
      if (attempt === 'reopened') await assert.rejects(answer(reply + ' '), /no longer open/);
      const queued = await answer(reply);
      assert.equal(queued.state, 'queued');
      assert.deepEqual(await answer(reply), queued);
      assert.equal((await requests.claim(owner))?.reply, reply);
    }
    await requests.settle(owner, id, { kind: 'satisfied' });
    assert.equal((await answer(reply)).state, 'finished');
  },
);

async function waitingProject(t: Parameters<typeof fixture>[0]) {
  const { directory, database, project, setup, sqlite } = await fixture(t);
  initialize(sqlite, project);
  await setup.cutover(directory, project);
  const requests = new WorkflowRequests(database);
  const caller = { remote: project, principal: 'operator' };
  return { requests, caller };
}

function verifyRounds(left: Coordination, right: Coordination, project: string) {
  const inventory = left.round(project, () => 'left');
  const other = right.round(project, () => 'right');
  assert.notEqual(inventory.id, other.id);
  assert.equal(other.inventory, 'right');
  right.completeRound(project, inventory.id);
  assert.deepEqual(
    left.round(project, () => assert.fail('lost inventory')),
    inventory,
  );
  left.completeRound(project, inventory.id);
  assert.equal(left.round(project, () => 'next').inventory, 'next');
}
