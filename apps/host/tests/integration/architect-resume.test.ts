import type { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';
import { workflowReceipt } from '../../../../packages/commands/src/index.js';
import {
  hostedProjectCoordination,
  readImportedTimeline,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { AppServerConnection } from '../../../../packages/execution/src/app-server.js';
import { HostedWorkerInterrupted } from '../../../../packages/workflow/src/index.js';
import {
  commandClient,
  commands,
  connectionString,
  fixture,
  gateway,
} from '../fixtures/hosted-workflow.js';
import { runHostedRequest } from '../../src/index.js';
import { hostLifetime } from '../../src/host-lifetime.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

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
  'an Architect disconnected by the App Server can resume the same approved delivery',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const owner = { remote, revision, worker: 'interrupted-host' };
    const source = await failedArchitecture(requests, owner, true, {
      kind: 'cancelled',
      reason: 'Codex App Server disconnected',
    });
    const { api, mcp } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    assert.deepEqual(
      (
        await mcp.callTool({
          name: 'architect_resume_status',
          arguments: { execution: source.execution },
        })
      ).structuredContent,
      { available: true },
    );
    const retry = await call('/' + source.id + '/retry', 'POST');
    assert.equal(retry.status, 202);
    const receipt = workflowReceipt.parse(await retry.json());
    assert.equal(receipt.id, source.id);
    assert.equal(receipt.execution, source.execution);
    const claim = await requests.claim({ ...owner, request: source.id, worker: 'replacement' });
    assert.equal(claim?.continuation?.proposal, source.proposal);
    assert.equal(claim?.continuation?.baseline, revision);
  },
);

test(
  'an interrupted Host leaves its Architect writer for the replacement to reconcile',
  { skip: !connectionString },
  async (t) => {
    const { database, project, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const caller = { remote, principal: 'isolated-operator' };
    const owner = {
      remote,
      revision,
      worker: 'isolated-host',
      directory: project.root,
      request: randomUUID(),
    };
    await requests.submit(caller, owner.request, { command: 'architecture_update' }, revision);
    const host = disconnectingHost(await commands(project, remote, owner.request));
    t.after(host.close);
    await assert.rejects(
      runHostedRequest(requests, host.commands, owner, host.signal),
      host.interrupted,
    );
    const receipt = await requests.read(caller, owner.request);
    assert.equal(receipt.state, 'running');
    assert.ok(receipt.execution);
    const before = await readImportedTimeline(database, remote, receipt.execution);
    assert(!before.events.some(({ observation }) => hasObservation(observation, 'outcome')));
    assert.equal(await requests.recover(owner, () => true), true);
    const next = await requests.claim({ ...owner, worker: 'replacement-host' });
    assert.equal(next?.id, receipt.id);
    assert.equal(next?.execution, receipt.execution);
  },
);

test(
  'the old disconnect diagnostic cannot reopen an operator-cancelled Architect',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const caller = { remote, principal: 'isolated-operator' };
    const owner = { remote, revision, worker: 'interrupted-host', request: randomUUID() };
    const feedback = 'Preserve the exact instruction.';
    await requests.submit(
      caller,
      owner.request,
      { command: 'architecture_update', feedback },
      revision,
    );
    assert.ok(await requests.claim(owner));
    const { journal } = recordFailedProposal(owner, owner.request, feedback, true);
    await requests.bind(owner, owner.request, journal.taskID);
    await requests.cancel(caller, owner.request);
    const outcome = { kind: 'cancelled', reason: 'Codex App Server disconnected' } as const;
    journal.finish(outcome);
    journal.close();
    await requests.settle(owner, owner.request, outcome);
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    assert.equal((await call('/' + owner.request + '/retry', 'POST')).status, 422);
  },
);

function disconnectingHost(service: Awaited<ReturnType<typeof commands>>) {
  const connection = new AppServerConnection(new PassThrough(), new PassThrough());
  return {
    ...hostLifetime(connection.signal),
    commands: atArchitectureAdmission(service, () => connection.close()),
    interrupted: (error: unknown) =>
      error instanceof HostedWorkerInterrupted && error.cause === connection.signal.reason,
  };
}

function atArchitectureAdmission(
  service: Awaited<ReturnType<typeof commands>>,
  interrupt: () => void,
): Awaited<ReturnType<typeof commands>> {
  return {
    ...service,
    updateArchitecture: (directory, feedback, observer, signal, continuation) =>
      service.updateArchitecture(
        directory,
        feedback,
        {
          ...observer,
          event(frame) {
            observer.event?.(frame);
            if (hasObservation(frame.observation, 'architectureExecution')) interrupt();
          },
        },
        signal,
        continuation,
      ),
  };
}

function hasObservation(value: unknown, key: string) {
  return Boolean(value && typeof value === 'object' && key in value);
}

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
  'an invalid staging check on retry preserves the prior exact Architect approval',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const owner = { remote, revision, worker: 'isolated-host' };
    const source = await failedArchitecture(requests, owner, true);
    const { api, mcp } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const receiptPath = '/' + source.id;
    const resumePath = '/architect/' + source.execution + '/resume';
    assert.equal((await call(receiptPath + '/retry', 'POST')).status, 202);
    const retrying = { ...owner, request: source.id };
    assert.equal((await requests.claim(retrying))?.execution, source.execution);
    const outcome = {
      kind: 'invalid',
      reason: 'The staging ref connection failed before checking the delivery',
    } as const;
    const journal = architectureJournal(retrying, source.id, source.request.feedback, true);
    assert.equal(journal.taskID, source.execution);
    journal.record({ architectureExecution: { revision } });
    journal.finish(outcome);
    journal.close();
    await requests.settle(retrying, source.id, outcome);
    const receipt = workflowReceipt.parse(await (await call(receiptPath)).json());
    assert.deepEqual(receipt.outcome, outcome);
    assert.equal(receipt.execution, source.execution);
    assert.equal(receipt.retryable, true);
    await verifyArchitectureRetry(call, resumePath, mcp, source, requests, retrying);
  },
);

test(
  'a confirmed worker exit preserves the approved Architect checkpoint across a failed replacement',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const caller = { remote, principal: 'isolated-operator' };
    const owner = { remote, revision, worker: 'departed-host', request: randomUUID() };
    const request = {
      command: 'architecture_update',
      feedback: 'Continue the exact approved batch',
    };
    await requests.submit(caller, owner.request, request, revision);
    assert.ok(await requests.claim(owner));
    const first = recordFailedProposal(owner, owner.request, request.feedback, true).journal;
    await requests.bind(owner, owner.request, first.taskID);
    first.close();
    assert.equal(await requests.recover(owner, () => false), false);
    assert.equal(await requests.recover(owner, () => true), true);

    const replacement = { ...owner, worker: 'replacement-host' };
    assert.equal((await requests.claim(replacement))?.execution, first.taskID);
    const resumed = architectureJournal(replacement, owner.request, request.feedback, true);
    assert.equal(resumed.taskID, first.taskID);
    resumed.finish({ kind: 'failed', reason: 'Transient preflight failure' });
    resumed.close();
    await requests.settle(replacement, owner.request, { kind: 'failed' });
    const receipt = await requests.read(caller, owner.request);
    const checkpoint = await requests.retryCheckpoint(caller, receipt);
    assert(checkpoint?.kind === 'architecture');
    assert.equal(checkpoint.continuation.baseline, revision);
    assert.equal((await requests.queueRetry(caller, checkpoint))?.execution, first.taskID);
  },
);

test(
  'an invalid Architect admission without an approved delivery remains unavailable to Retry',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const caller = { remote, principal: 'isolated-operator' };
    const id = randomUUID();
    const request = { command: 'architecture_update', feedback: 'Unadmitted Architect fixture' };
    await requests.submit(caller, id, request, revision);
    const owner = { remote, revision, worker: 'isolated-host', request: id };
    assert.ok(await requests.claim(owner));
    await requests.settle(owner, id, { kind: 'invalid', reason: 'Unsupported repository' });
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const receipt = workflowReceipt.parse(await (await call('/' + id)).json());
    assert.equal(receipt.execution, null);
    assert.equal(receipt.retryable, false);
    assert.equal((await call('/' + id + '/retry', 'POST')).status, 422);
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
  outcome: { kind: 'failed' | 'cancelled'; reason: string } = {
    kind: 'failed',
    reason: 'Host failed after approval',
  },
) {
  const id = randomUUID();
  const request = { command: 'architecture_update', feedback: 'Preserve the exact instruction.' };
  const caller = { remote: owner.remote, principal: 'isolated-operator' };
  await requests.submit(caller, id, request, owner.revision);
  const receiver = pinned ? { ...owner, request: id } : owner;
  assert.ok(await requests.claim(receiver));
  const { journal, proposal } = recordFailedProposal(owner, id, request.feedback, pinned);
  journal.finish(outcome);
  journal.close();
  await requests.bind(receiver, id, journal.taskID);
  await requests.settle(receiver, id, outcome);
  return { id, execution: journal.taskID, request, proposal };
}

function recordFailedProposal(
  owner: { remote: string; revision: string; worker: string },
  id: string,
  goal: string,
  pinned: boolean,
) {
  const journal = architectureJournal(owner, id, goal, pinned);
  const proposal = 'approved-batch';
  journal.record({ architectureExecution: { revision: owner.revision } });
  journal.record({
    architectureDecision: { id: proposal, action: 'approve', baseline: owner.revision },
  });
  journal.record({ architectureDelivery: proposal });
  return { journal, proposal };
}

function architectureJournal(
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
  return journal;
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
