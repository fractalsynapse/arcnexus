import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  type Coordination,
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
  hostedParallelMigration,
  nativeMergeReceiptMigration,
} from '../../../../packages/coordination/src/index.js';
import {
  beforeDatabaseDrop,
  connect,
  fixture,
  url,
  verifyUpgrade,
} from '../fixtures/hosted-coordination.js';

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
    const peer = await connect(database.fixtureUrl);
    beforeDatabaseDrop(t, () => peer.end());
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
    await verifyParallelJournals(database.fixtureUrl, first, second, project, left, right);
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
  connectionString: string,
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
    connectionString,
  });
  const journal = coordination.admit(project, goal, true, 'hosted:' + receipt);
  assert(journal instanceof Journal);
  const caller = { remote: project, principal: 'operator' };
  assert.equal((await requests.read(caller, receipt)).execution, journal.taskID);
  return { owner, journal };
}

async function verifyParallelJournals(
  connectionString: string,
  first: WorkflowRequests,
  second: WorkflowRequests,
  project: string,
  left: string,
  right: string,
) {
  const a = await claimTask(connectionString, first, project, left, 'Left goal');
  const b = await claimTask(connectionString, second, project, right, 'Right goal');
  try {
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
  'an upgrade preserves waiting tasks and their exact gates before independent answers',
  { skip: !url },
  async (t) => {
    const migration = nativeMergeReceiptMigration.id;
    const { directory, database, project, setup, sqlite } = await fixture(t, migration);
    initialize(sqlite, project);
    await setup.cutover(directory, project);
    const requests = new WorkflowRequests(database);
    const caller = { remote: project, principal: 'operator' };
    const a = await waitingTask(requests, caller, 'First goal');
    const b = await waitingTask(requests, caller, 'Second goal');
    await verifyUpgrade(database, migration, setup.migrate, () =>
      Promise.all([requests.read(caller, a.id), requests.read(caller, b.id)]),
    );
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
  'task admission upgrade refuses a live writer before preserving its drained gate',
  { skip: !url },
  async (t) => {
    const migration = hostedParallelMigration.id;
    const { directory, database, project, setup, sqlite } = await fixture(t, migration);
    initialize(sqlite, project);
    await setup.cutover(directory, project);
    const id = randomUUID();
    const gate = historicalArchitectureGate();
    const request = { command: 'architecture_update' };
    await database.query(
      "INSERT INTO arcnexus_coordination.workflow_requests (id,project,principal,request,revision,state,worker) VALUES ($1,$2,'operator',$3,'revision','running','old-worker')",
      [id, project, request],
    );
    await assert.rejects(setup.migrate(), /Drain and reconcile hosted writers/);
    await database.query(
      "UPDATE arcnexus_coordination.workflow_requests SET state='waiting',worker=NULL,gate=$2 WHERE id=$1",
      [id, gate],
    );
    const read = async () =>
      (
        await database.query(
          'SELECT state, gate, request, revision FROM arcnexus_coordination.workflow_requests WHERE id=$1',
          [id],
        )
      ).rows;
    await verifyUpgrade(database, migration, setup.migrate, read);
    await verifyHistoricalGate(database, project, id, gate);
  },
);

async function verifyHistoricalGate(
  database: Awaited<ReturnType<typeof connect>>,
  remote: string,
  id: string,
  gate: ReturnType<typeof historicalArchitectureGate>,
) {
  const receipt = await new WorkflowRequests(database).read({ remote, principal: 'operator' }, id);
  assert.equal(receipt.state, 'waiting');
  assert.deepEqual(receipt.gate, gate);
}

function historicalArchitectureGate() {
  return {
    id: randomUUID(),
    question: 'Approve the exact protected architecture batch?',
    review: { kind: 'architecture', id: 'retained-batch', baseline: 'a'.repeat(40) },
  } as const;
}
