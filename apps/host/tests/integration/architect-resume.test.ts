import type { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { workflowReceipt } from '../../../../packages/commands/src/index.js';
import {
  hostedProjectCoordination,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import {
  commandClient,
  commands,
  connectionString,
  fixture,
  gateway,
} from '../fixtures/hosted-workflow.js';
import { runHostedRequest } from '../../src/index.js';

export const suite = { owner: 'host-app', level: 'integration', tags: ['postgresql'] } as const;

test(
  'failed Architect delivery supports a guarded resume through REST and MCP',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const owner = { remote, revision, worker: 'isolated-host' };
    const source = await failedArchitecture(requests, owner);
    let staging = 'b'.repeat(40);
    const { api, mcp } = await gateway(t, requests, remote, revision, async () => staging);
    const call = commandClient(api);
    const path = '/architect/' + source.execution + '/resume';
    assert.equal((await (await call('/architect/unknown/resume')).json()).available, false);
    const stale = await call(path, 'POST', { id: randomUUID() });
    assert.equal(stale.status, 422);
    assert.match((await stale.json()).error, /Staging has changed/);
    staging = revision;
    const status = await mcp.callTool({
      name: 'architect_resume_status',
      arguments: { execution: source.execution },
    });
    assert.deepEqual(status.structuredContent, { available: true });
    await verifyArchitectureRetry(call, path, mcp, source, requests, owner);
  },
);

test(
  'Retry resumes the authoritative Architect receipt and ignores a duplicate admission',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const owner = { remote, revision, worker: 'isolated-host' };
    const source = await failedArchitecture(requests, owner);
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const path = '/' + source.id;
    const receipt = workflowReceipt.parse(await (await call(path)).json());
    assert.equal(receipt.retryable, true);
    const stale = await call(path + '/retry', 'POST', { version: '0' });
    assert.equal(stale.status, 422);
    assert.equal((await call('/' + randomUUID() + '/retry', 'POST')).status, 409);
    const retry = await call(path + '/retry', 'POST', { version: receipt.version });
    assert.equal(retry.status, 202);
    const queued = workflowReceipt.parse(await retry.json());
    assert.equal(queued.id, source.id);
    assert.equal(queued.execution, source.execution);
    assert.equal(queued.state, 'queued');
    const duplicate = await call(path + '/retry', 'POST', { version: receipt.version });
    assert.equal(duplicate.status, 202);
    assert.equal(workflowReceipt.parse(await duplicate.json()).version, queued.version);
  },
);

test(
  'a protected Host rechecks the approval baseline after exact Retry is queued',
  { skip: !connectionString },
  async (t) => {
    const { database, project, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const worker = { remote, revision, directory: project.root, worker: 'isolated-host' };
    const source = await failedArchitecture(requests, worker, true);
    const owner = { ...worker, request: source.id };
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    assert.equal((await call('/' + source.id + '/retry', 'POST')).status, 202);
    project.git('commit', '--allow-empty', '-m', 'Advance fixture staging');
    project.git('checkout', '--detach', revision);
    assert.ok(
      await runHostedRequest(
        requests,
        await commands(project, remote, source.id),
        owner,
        new AbortController().signal,
      ),
    );
    const receipt = workflowReceipt.parse(await (await call('/' + source.id)).json());
    assert.equal(receipt.execution, source.execution);
    assert.match(JSON.stringify(receipt.outcome), /Staging has changed since approval/);
    assert.equal(receipt.gate, null);
  },
);

async function failedArchitecture(
  requests: WorkflowRequests,
  owner: { remote: string; revision: string; worker: string },
  pinned = false,
) {
  const id = randomUUID();
  const request = { command: 'architecture_update', feedback: 'Preserve the exact instruction.' };
  const caller = { remote: owner.remote, principal: 'isolated-operator' };
  await requests.submit(caller, id, request, owner.revision);
  const receiver = pinned ? { ...owner, request: id } : owner;
  assert.ok(await requests.claim(receiver));
  const { journal, proposal } = recordFailedProposal(owner, id, request.feedback, pinned);
  journal.finish({ kind: 'failed', reason: 'Host failed after approval' });
  journal.close();
  await requests.bind(receiver, id, journal.taskID);
  await requests.settle(receiver, id, { kind: 'failed' });
  return { id, execution: journal.taskID, request, proposal };
}

function recordFailedProposal(
  owner: { remote: string; revision: string; worker: string },
  id: string,
  goal: string,
  pinned: boolean,
) {
  const coordination = hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    ...(pinned && { request: id, exclusivePublication: true }),
    connectionString: connectionString!,
  });
  const journal = pinned
    ? coordination.admit(
        owner.remote,
        goal,
        true,
        JSON.stringify([id, 'architecture:update']),
        true,
      )
    : coordination.admit(owner.remote, 'Approved architecture fixture');
  assert.ok(journal && 'record' in journal);
  const proposal = 'approved-batch';
  journal.record({ architectureExecution: { revision: owner.revision } });
  journal.record({
    architectureDecision: { id: proposal, action: 'approve', baseline: owner.revision },
  });
  journal.record({ architectureDelivery: proposal });
  return { journal, proposal };
}

async function verifyArchitectureRetry(
  call: ReturnType<typeof commandClient>,
  path: string,
  mcp: McpClient,
  source: Awaited<ReturnType<typeof failedArchitecture>>,
  requests: WorkflowRequests,
  owner: { remote: string; revision: string; worker: string },
) {
  const id = randomUUID();
  const queued = await mcp.callTool({
    name: 'resume_architect',
    arguments: { execution: source.execution, id },
  });
  const receipt = workflowReceipt.parse(queued.structuredContent);
  assert.equal(receipt.id, source.id);
  assert.equal(receipt.execution, source.execution);
  assert.equal(receipt.state, 'queued');
  assert.deepEqual(receipt.request, source.request);
  assert.equal(receipt.gate, null);
  assert.equal((await call(path, 'POST', { id })).status, 202);
  assert.equal((await call(path, 'POST', { id: randomUUID() })).status, 202);
  const retained = await requests.claim(owner);
  assert.equal(retained?.id, source.id);
  assert.equal(retained?.continuation?.proposal, source.proposal);
  assert.equal(retained?.continuation?.baseline, owner.revision);
  assert.equal((await (await call('/' + source.id)).json()).state, 'running');
}
