import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { workflowReceipt, type WorkflowRequest } from '../../../../packages/commands/src/index.js';
import {
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
} from '../../../../packages/coordination/src/index.js';
import { commandClient, connectionString, fixture, gateway } from '../fixtures/hosted-workflow.js';

export const suite = { owner: 'host-app', level: 'integration', tags: ['postgresql'] } as const;

test(
  'MCP retries the exact retained activity and preserves its committed cursor',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const receipt = await interruptedTask(requests, { remote, revision });
    const { mcp } = await gateway(t, requests, remote, revision);
    const retry = { id: receipt.id, version: receipt.version };
    const resumed = await mcp.callTool({ name: 'retry_workflow', arguments: retry });
    const selected = workflowReceipt.parse(resumed.structuredContent);
    assert.equal(selected.id, receipt.id);
    assert.equal(selected.execution, receipt.execution);
    assert.equal(selected.state, 'queued');
    const owner = { remote, revision, request: receipt.id, worker: 'retry-host' };
    assert.equal((await requests.claim(owner))?.id, receipt.id);
    const run = hostedProjectCoordination({
      project: remote,
      request: receipt.id,
      worker: owner.worker,
      connectionString: connectionString!,
    });
    const recovered = run.admit(remote, 'Retained Activity fixture', true, 'hosted:' + receipt.id);
    assert.ok(recovered instanceof Journal);
    try {
      assert.equal(recovered.taskID, receipt.execution);
      assert.ok(recovered.retained?.events.some((entry) => 'position' in (entry as object)));
      recovered.finish({ kind: 'satisfied' });
    } finally {
      recovered.close();
    }
  },
);

test(
  'an open answer or a failed authoring operation without a checkpoint cannot Retry',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const caller = { remote, principal: 'isolated-operator' };
    const id = randomUUID();
    const owner = { remote, revision, request: id, worker: 'retry-host' };
    await requests.submit(caller, id, { command: 'architecture_update' }, revision);
    await requests.claim(owner);

    const gate = { id: 'unresolved-review', question: 'Approve the architecture?' };
    await requests.settle(owner, id, { kind: 'blocked' }, gate);
    assert.equal((await call('/' + id + '/retry', 'POST')).status, 422);
    assert.deepEqual((await (await call('/' + id)).json()).gate, gate);

    await requests.answer(caller, id, gate.id, 'Proceed');
    await requests.claim(owner);
    await requests.settle(owner, id, { kind: 'failed' });
    assert.equal((await (await call('/' + id)).json()).retryable, false);
    assert.equal((await call('/' + id + '/retry', 'POST')).status, 422);
  },
);

for (const failed of [
  { command: 'task_run', goal: 'Interrupted before Direction returned a plan' },
  { command: 'task_plan', mode: 'recommend-objectives' },
  { command: 'architecture_update', feedback: 'Interrupted before a proposal was ready' },
  { command: 'refine', rounds: '1' },
] as const) {
  test(
    `Retry resumes ${failed.command} from admission before a plan or approval`,
    { skip: !connectionString },
    async (t) => {
      const { database, remote, revision } = await fixture(t);
      const requests = new WorkflowRequests(database);
      const { source, owner } = await earlyFailure(requests, { remote, revision }, failed);
      const { api } = await gateway(t, requests, remote, revision);
      const call = commandClient(api);
      const path = '/' + source.id;
      const current = workflowReceipt.parse(await (await call(path)).json());
      assert.equal(current.retryable, true);
      const response = await call(path + '/retry', 'POST', { version: current.version });
      assert.equal(response.status, 202);
      const retried = workflowReceipt.parse(await response.json());
      assert.equal(retried.id, source.id);
      assert.equal(retried.execution, source.execution);
      assert.deepEqual(retried.request, failed);
      assert.ok(await requests.claim(owner));
      const resumed = admission(owner, failed);
      try {
        assert.equal(resumed.taskID, source.execution);
        assert.deepEqual(
          resumed.retained?.events.find((event) => 'baseRevision' in (event as object)),
          { baseRevision: revision },
        );
      } finally {
        resumed.close();
      }
    },
  );
}

test(
  'an immutable blocked contributor head stays ineligible without a trusted recovery marker',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { source } = await earlyFailure(
      requests,
      { remote, revision },
      {
        command: 'task_run',
        goal: 'Review contributor pull request #7',
        contributor: { pr: '7', head: revision },
      },
      'blocked',
    );
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const path = '/' + source.id;
    assert.equal(workflowReceipt.parse(await (await call(path)).json()).retryable, false);
    assert.equal((await call(path + '/retry', 'POST')).status, 422);
  },
);

/** Retain an actual hosted journal admission without any accepted plan or decision. */
async function earlyFailure(
  requests: WorkflowRequests,
  { remote, revision }: { remote: string; revision: string },
  request: WorkflowRequest,
  outcome: 'blocked' | 'failed' = 'failed',
) {
  const id = randomUUID();
  const caller = { remote, principal: 'isolated-operator' };
  const owner = { remote, revision, request: id, worker: 'initial-host' };
  await requests.submit(caller, id, request, revision);
  assert.ok(await requests.claim(owner));
  const run = admission(owner, request);
  run.record({ baseRevision: revision });
  run.finish({ kind: outcome, reason: 'Fixture provider interruption', evidence: [] });
  run.close();
  await requests.bind(owner, id, run.taskID);
  await requests.settle(owner, id, { kind: outcome });
  return { source: await requests.read(caller, id), owner };
}

/** Use the same logical admission on the fixture's first attempt and retry. */
function admission(
  { remote, request: id, worker }: { remote: string; request: string; worker: string },
  request: WorkflowRequest,
) {
  const parallel = request.command === 'task_run' && Boolean(request.goal);
  const coordination = hostedProjectCoordination({
    project: remote,
    request: id,
    worker,
    connectionString: connectionString!,
    exclusivePublication: !parallel,
  });
  const scope = parallel ? 'hosted:' + id : JSON.stringify([id, 'fixture:' + request.command]);
  const goal =
    request.command === 'task_run'
      ? request.goal!
      : 'Fixture admitted before a recoverable failure';
  const run = coordination.admit(remote, goal, true, scope, !parallel);
  assert.ok(run instanceof Journal);
  return run;
}

async function interruptedTask(
  requests: WorkflowRequests,
  { remote, revision }: { remote: string; revision: string },
) {
  const id = randomUUID();
  const caller = { remote, principal: 'isolated-operator' };
  const owner = { remote, revision, request: id, worker: 'initial-host' };
  const goal = 'Retained Activity fixture';
  await requests.submit(caller, id, { command: 'task_run', goal }, revision);
  assert.ok(await requests.claim(owner));
  const coordination = hostedProjectCoordination({
    project: remote,
    request: id,
    worker: owner.worker,
    connectionString: connectionString!,
  });
  const run = coordination.admit(remote, goal, true, 'hosted:' + id);
  assert.ok(run instanceof Journal);
  try {
    run.record({ plan: { milestones: [] } });
    run.record({ position: { completed: 0, activities: { engineering: 1 } } });
    run.finish({ kind: 'failed' });
  } finally {
    run.close();
  }
  await requests.settle(owner, id, { kind: 'failed' });
  return requests.read(caller, id);
}
