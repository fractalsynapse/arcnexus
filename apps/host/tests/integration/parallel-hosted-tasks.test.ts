import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Client } from 'pg';
import { WorkflowRequests } from '../../../../packages/coordination/src/index.js';
import { serveHostedRequests } from '../../src/index.js';
import { commands, connectionString, fixture } from '../fixtures/hosted-workflow.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

test(
  'Hosts independently execute and settle their exact same-project receipts',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision, project } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const operator = { remote, principal: 'isolated-operator' };
    const services = await commands(project, remote);
    const owner = { remote, revision, directory: project.root };
    const start = (goal: string) => launchFixture(t, requests, operator, owner, services, goal);
    const [first, second] = await Promise.all([
      start('First explicit goal'),
      start('Second explicit goal'),
    ]);

    try {
      assert.deepEqual(await Promise.all([first.started, second.started]), [
        { directory: project.root, goal: 'First explicit goal', scope: 'hosted:' + first.id },
        { directory: project.root, goal: 'Second explicit goal', scope: 'hosted:' + second.id },
      ]);
      await verifyReceiptStates(requests, operator, [first.id, second.id], ['running', 'running']);
      first.release();
      await first.complete;
      await verifyReceiptStates(requests, operator, [first.id, second.id], ['finished', 'running']);
    } finally {
      first.release();
      second.release();
      await Promise.all([first.complete, second.complete]);
    }

    assert.equal((await requests.read(operator, second.id)).state, 'finished');
  },
);

async function verifyReceiptStates(
  requests: WorkflowRequests,
  operator: Parameters<WorkflowRequests['read']>[0],
  ids: string[],
  states: string[],
) {
  const receipts = await Promise.all(ids.map((id) => requests.read(operator, id)));
  assert.deepEqual(
    receipts.map(({ state }) => state),
    states,
  );
  const lanes = await requests.runLanes(operator);
  assert.deepEqual(
    ids.map((id) => lanes.find((lane) => lane.id === id)?.state),
    states,
  );
  assert.ok(lanes.every((lane) => lane.instruction.endsWith('explicit goal')));
  assert.deepEqual(await requests.runLanes({ ...operator, principal: 'another-operator' }), []);
}

async function launchFixture(
  t: TestContext,
  requests: WorkflowRequests,
  operator: Parameters<WorkflowRequests['read']>[0],
  assignment: Omit<Parameters<typeof serveHostedRequests>[2], 'worker'>,
  services: Parameters<typeof serveHostedRequests>[1],
  goal: string,
) {
  const id = randomUUID();
  await requests.submit(operator, id, { command: 'task_run', goal }, assignment.revision);
  const worker = await workerRequests(t);
  const release = completion<void>();
  const start = completion<Parameters<typeof services.runTask>[0]>();
  const runTask: typeof services.runTask = async (input) => {
    start.resolve(input);
    await release.promise;
    return { kind: 'satisfied', commit: assignment.revision, summary: goal, evidence: [] };
  };
  const owner = { ...assignment, worker: id, request: id };
  const complete = serveHostedRequests(worker, { ...services, runTask }, owner, t.signal);
  const started = expectExecution(start.promise, complete);
  return { id, started, release: release.resolve, complete };
}

function expectExecution<T>(started: Promise<T>, complete: Promise<void>) {
  return Promise.race([
    started,
    complete.then(() => {
      throw new Error('The pinned Host exited without executing its receipt');
    }),
  ]);
}

function completion<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function workerRequests(t: TestContext) {
  const database = new Client({ connectionString });
  await database.connect();
  t.after(() => database.end());
  return new WorkflowRequests(database);
}
