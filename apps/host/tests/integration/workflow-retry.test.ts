import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { workflowReceipt } from '../../../../packages/commands/src/index.js';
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
