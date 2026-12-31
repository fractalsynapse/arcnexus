import { verifyAdmissionHold, verifyAdmissionCancellation } from '../fixtures/admission-hold.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { Client } from 'pg';
import { dispatchWorkflow, workflowReceipt } from '../../../../packages/commands/src/index.js';
import {
  hostedProjectCoordination,
  readImportedTimeline,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { runHostedRequest } from '../../src/index.js';
import { configureHostGit } from '../../src/github-binding.js';
import { readGit } from '../../../../packages/foundation/src/index.js';
import {
  commandClient,
  commands,
  connectionString,
  fixture,
  gateway,
  type Api,
} from '../fixtures/hosted-workflow.js';
import type { ObjectiveReview } from '../../../../packages/planner/src/objective-review.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['postgresql', 'supervised'],
} as const;

const command = { command: 'refine', rounds: '1' } as const;

test('a Git-only Host can author a checkpoint without a GitHub binding', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'arc-host-git-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const remote = pathToFileURL(join(directory, 'remote.git')).href;
  readGit(directory, 'init');
  assert.equal(configureHostGit(directory, remote, false), undefined);
  readGit(directory, 'commit', '--allow-empty', '-m', 'Retain a checked task checkpoint');
  assert.equal(
    readGit(directory, 'log', '-1', '--format=%ae').trim(),
    'arcnexus-host@arcnexus.invalid',
  );
});

test(
  'the actual Host resumes a held refinement through its PostgreSQL journal',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, project } = await fixture(t);
    const signal = new AbortController().signal;
    const first = await commands(project, remote);
    const held = await dispatchWorkflow(first, project.root, command, { progress() {} }, signal);
    assert.equal(held.kind, 'blocked', JSON.stringify(held));
    const second = await commands(project, remote);
    const questions: string[] = [];
    const complete = await dispatchWorkflow(
      second,
      project.root,
      command,
      {
        progress() {},
        async answer(question: string) {
          questions.push(question);
          return 'Use the existing verified baseline.';
        },
      },
      signal,
    );
    assert.equal(complete.kind, 'planned', JSON.stringify(complete));
    assert.match(JSON.stringify(questions), /planner/);
    await verifyResumedRefinement(database, remote);
  },
);

async function verifyResumedRefinement(database: Client, remote: string) {
  const { rows } = await database.query<{ task_id: string }>(
    'SELECT DISTINCT task_id FROM arcnexus_coordination.runs WHERE project=$1 AND goal=$2',
    [remote, 'Continuous refinement'],
  );
  assert.equal(rows.length, 1);
  const replay = await readImportedTimeline(database, remote, rows[0]!.task_id);
  assert.ok(
    replay.events.some(({ observation }) =>
      JSON.stringify(observation).includes('Use the existing verified baseline.'),
    ),
  );
}

test(
  'REST admits one command and MCP answers its exact retained approval',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, project, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { api, mcp } = await gateway(t, requests, remote, revision);
    await verifyContract(api);
    const id = randomUUID();
    const call = commandClient(api);
    await verifyAdmission(call, id);
    const worker = await commands(project, remote);
    const signal = new AbortController().signal;
    const owner = { remote, revision, directory: project.root, worker: 'isolated-host' };
    await runHostedRequest(requests, worker, owner, signal);
    const held = await (await call('/' + id)).json();
    assert.equal(held.state, 'waiting', JSON.stringify(held));
    assert.equal(
      (await call('/' + id + '/answer', 'POST', { gate: 'different', answer: 'approve' })).status,
      409,
    );
    const response = await mcp.callTool({
      name: 'answer_workflow',
      arguments: { id, gate: held.gate.id, answer: 'Use the verified baseline.' },
    });
    assert.equal(response.isError, undefined, JSON.stringify(response));
    await runHostedRequest(requests, worker, owner, signal);
    const completed = await (await call('/' + id)).json();
    assert.equal(completed.state, 'finished');
    assert.equal(completed.outcome.kind, 'planned');
    assert.equal(completed.execution, held.execution);
  },
);

test(
  'an invalid objective edit leaves the review open and returns its diagnostic',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const receipts = new WorkflowRequests(database);
    const { api } = await gateway(t, receipts, remote, revision);
    const { id, review } = await holdObjectiveReview(receipts, remote, revision);
    const call = commandClient(api);
    const submit = (content: string) =>
      call('/' + id + '/answer', 'POST', {
        gate: review.id,
        answer: JSON.stringify({ action: 'revise', edits: { recovery: content } }),
      });
    const rejected = await submit('---\nid: recovery\n---\n');
    assert.equal(rejected.status, 422);
    assert.match((await rejected.json()).error, /recovery.*Markdown body/i);
    const changedID = await submit('---\nid: different\n---\n# Recovery');
    assert.equal(changedID.status, 422);
    assert.match((await changedID.json()).error, /original objective ID/);
    const current = await (await call('/' + id)).json();
    assert.equal(current.state, 'waiting');
    assert.equal(current.gate.id, review.id);
    assert.equal((await submit('---\nid: recovery\n---\n# Corrected body')).status, 202);
  },
);

async function holdObjectiveReview(receipts: WorkflowRequests, remote: string, revision: string) {
  const owner = { remote, revision, worker: 'isolated-host' };
  const id = randomUUID();
  const review = objectiveGate(revision);
  await receipts.submit(
    { remote, principal: 'isolated-operator' },
    id,
    { command: 'task_plan', mode: 'recommend-objectives' },
    revision,
  );
  assert.equal((await receipts.claim(owner))?.id, id);
  await receipts.settle(
    owner,
    id,
    { kind: 'blocked' },
    { id: review.id, question: 'Review?', review },
  );
  return { id, review };
}

function objectiveGate(revision: string): ObjectiveReview {
  return {
    id: 'exact-objective',
    revision,
    readOnly: false,
    summary: 'Review recovery',
    drafts: [
      {
        id: 'recovery',
        category: 'delivery',
        title: 'Recovery',
        gap: 'Recovery intent',
        path: '.arc/objectives/delivery/recovery.md',
        before: null,
        content: '---\nid: recovery\n---\n# Recovery',
        sources: [{ path: 'docs/recovery.md', quote: 'Rehearse recovery' }],
      },
    ],
  };
}

async function verifyContract(api: Api) {
  const spec = await (
    await api(new Request('http://arc.local/projects/fixture/openapi.json'))
  ).json();
  assert.ok(spec.paths['/projects/{project}/commands'].post.responses['202']);
  const approval = spec.paths['/projects/{project}/commands/{id}/answer'].post;
  assert.deepEqual(approval.requestBody.content['application/json'].schema.required, [
    'gate',
    'answer',
  ]);
}

test(
  'project documentation settings use the normal exact architecture review gate',
  { skip: !connectionString },
  async (t) => {
    const { database, project, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const worker = await commands(project, remote);
    const signal = new AbortController().signal;
    const owner = { remote, revision, directory: project.root, worker: 'isolated-host' };
    const id = randomUUID();
    const request = {
      command: 'architecture_update',
      documentation: { revision, directories: ['.arc/goals'] },
    };
    assert.equal((await call('', 'POST', { id, request })).status, 202);
    assert.ok(await runHostedRequest(requests, worker, owner, signal));
    const held = workflowReceipt.parse(await (await call('/' + id)).json());
    assert.equal(held.state, 'waiting', JSON.stringify(held.outcome));
    assert.match(held.gate!.question, /documentationDirectories:\n\+ {2}- \.arc\/goals/);
    const read = () => project.architecture.capture(project.root).project.documentationDirectories;
    assert.equal(read(), undefined);
    await declineSettings(call, held.id, held.gate!.id);
    assert.ok(await runHostedRequest(requests, worker, owner, signal));
    const finished = workflowReceipt.parse(await (await call('/' + id)).json());
    assert.equal(finished.state, 'finished');
    assert.equal(finished.execution, held.execution);
    assert.equal(read(), undefined);
  },
);

async function declineSettings(call: ReturnType<typeof commandClient>, id: string, gate: string) {
  assert.equal((await call('/' + id + '/answer', 'POST', { gate, answer: 'skip' })).status, 202);
}

test(
  'hosted Architect accepts revision feedback for the retained staging baseline',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { api } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const owner = { remote, revision, worker: 'isolated-host' };
    const id = randomUUID();
    const execution = randomUUID();
    const review = { kind: 'architecture', id: 'batch', baseline: 'b'.repeat(40) } as const;
    const gate = { id: 'held-gate', question: 'Review architecture proposal', review };
    const request = { command: 'architecture_update' };
    assert.equal((await call('', 'POST', { id, request })).status, 202);
    assert.equal((await requests.claim(owner))?.id, id);
    await requests.bind(owner, id, execution);
    await requests.settle(owner, id, { kind: 'blocked' }, gate);
    const decide = (baseline: string) => architectureFeedback(review.id, baseline);
    const answer = (decision: string) =>
      call('/' + id + '/answer', 'POST', { gate: gate.id, answer: decision });
    assert.equal((await answer(decide(revision))).status, 409);
    await verifyArchitectureAcknowledgement(
      answer,
      decide(review.baseline),
      execution,
      async () => {
        assert.equal((await requests.claim(owner))?.reply, decide(review.baseline));
        await requests.settle(owner, id, { kind: 'no-change' });
      },
    );
  },
);

test(
  'MCP accepts the documented approve shortcut for an architecture review',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const { api, mcp } = await gateway(t, requests, remote, revision);
    const call = commandClient(api);
    const owner = { remote, revision, worker: 'isolated-host' };
    const id = randomUUID();
    const execution = randomUUID();
    const review = { kind: 'architecture', id: 'batch', baseline: 'b'.repeat(40) } as const;
    const gate = { id: 'held-gate', question: 'Review architecture proposal', review };
    const request = { command: 'architecture_update' };
    assert.equal((await call('', 'POST', { id, request })).status, 202);
    assert.equal((await requests.claim(owner))?.id, id);
    await requests.bind(owner, id, execution);
    await requests.settle(owner, id, { kind: 'blocked' }, gate);
    const accepted = await answerArchitectureShortcut(mcp, id, gate.id);
    assert.equal(accepted.state, 'queued');
    assert.equal(accepted.execution, execution);
    assert.equal((await requests.claim(owner))?.reply, 'approve');
    await requests.settle(owner, id, { kind: 'no-change' });
    assert.equal((await answerArchitectureShortcut(mcp, id, gate.id)).state, 'finished');
  },
);

async function answerArchitectureShortcut(
  mcp: Awaited<ReturnType<typeof gateway>>['mcp'],
  id: string,
  gate: string,
) {
  const response = await mcp.callTool({
    name: 'answer_workflow',
    arguments: { id, gate, answer: 'approve' },
  });
  assert.equal(response.isError, undefined, JSON.stringify(response));
  return workflowReceipt.parse(response.structuredContent);
}

function architectureFeedback(id: string, baseline: string) {
  return JSON.stringify({ action: 'revise', id, baseline, feedback: 'Cover all operations.' });
}

async function verifyArchitectureAcknowledgement(
  answer: (decision: string) => Promise<Response>,
  decision: string,
  execution: string,
  finish: () => Promise<void>,
) {
  const accepted = await answer(decision);
  assert.equal(accepted.status, 202);
  assert.equal(workflowReceipt.parse(await accepted.json()).execution, execution);
  for (const state of ['queued', 'finished']) {
    const replay = await answer(decision);
    assert.equal(replay.status, 202);
    assert.equal(workflowReceipt.parse(await replay.json()).state, state);
    assert.equal(
      (await answer(decision.replace('Cover all operations.', 'Cover the changed operation only.')))
        .status,
      409,
    );
    if (state === 'queued') await finish();
  }
}

test(
  'a queued Plan retains its folder selection across retries',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const operator = { remote, principal: 'isolated-operator' };
    const owner = { remote, revision, worker: 'isolated-host' };
    const id = randomUUID();
    const plan = { command: 'task_plan', mode: 'recommend-objectives' };
    await requests.submit(operator, id, plan, revision, []);
    await requests.submit(operator, id, plan, revision, ['.arc/goals']);
    const claimed = await requests.claim(owner);
    assert.deepEqual(claimed?.documentationDirectories, []);
  },
);

async function verifyAdmission(call: ReturnType<typeof commandClient>, id: string) {
  assert.equal((await call('', 'POST', { id, request: { command: 'task_plan' } })).status, 202);
  assert.equal(
    (await call('', 'POST', { id: randomUUID(), request: { command: 'task_plan' } })).status,
    409,
  );
}

test(
  'a stopped Host retains its queued decision and marks its old journal inactive',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const owner = { remote, revision, worker: 'departed-host' };
    const caller = { remote, principal: 'isolated-operator' };
    const requests = new WorkflowRequests(database);
    const id = randomUUID();
    await requests.submit(caller, id, { command: 'task_plan' }, revision);
    assert.equal((await requests.claim(owner))?.id, id);
    const coordination = hostedProjectCoordination({
      project: remote,
      worker: owner.worker,
      connectionString: connectionString!,
    });
    const departed = coordination.admit(remote, 'Retained work');
    assert.ok('record' in departed);
    departed.record({ message: 'Committed before disconnect' });
    departed.close();
    assert.equal(await requests.recover(owner, () => false), false);
    assert.equal(await requests.recover(owner, (worker) => worker === owner.worker), true);
    assert.equal((await requests.claim({ remote, revision, worker: 'replacement' }))?.id, id);
    const replay = await readImportedTimeline(database, remote, departed.taskID);
    assert.match(JSON.stringify(replay.events), /Committed before disconnect/);
    assert.match(JSON.stringify(replay.events), /Hosted writer exited/);
  },
);

test(
  'a stopped bare Run finishes the original round from its durable aggregate',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const owner = { remote, revision, worker: 'departed-round' };
    const operator = { remote, principal: 'isolated-operator' };
    const id = randomUUID();
    await requests.submit(operator, id, { command: 'task_run' }, revision);
    assert.equal((await requests.claim(owner))?.id, id);
    const store = hostedProjectCoordination({
      project: remote,
      worker: owner.worker,
      connectionString: connectionString!,
    });
    const round = store.round(remote, () => '[]');
    const completed = { kind: 'round', round: round.id, completed: true, goals: [] } as const;
    await requests.completeRound(owner, id, completed);
    assert.equal(await requests.recover(owner, () => true), true);
    const result = await requests.read(operator, id);
    assert.equal(result.state, 'finished');
    assert.deepEqual(result.outcome, completed);
    const next = store.round(remote, () => '[]');
    assert.notEqual(next.id, completed.round);
  },
);

test(
  'the project command stream follows committed gates and replays the retained receipt',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const receipts = new WorkflowRequests(database);
    const { api } = await gateway(t, receipts, remote, revision);
    const operator = { remote, principal: 'isolated-operator' };
    const owner = { remote, revision, worker: 'stream-worker' };
    const id = randomUUID();
    const address = new Request('http://arc.local/projects/fixture/commands/current', {
      headers: { accept: 'text/event-stream' },
    });
    const response = await api(address);
    assert.equal(response.status, 200);
    const stream = response.body!.getReader();
    try {
      assert.equal((await nextReceipt(stream)).receipt, null);
      await receipts.submit(operator, id, { command: 'task_plan' }, revision);
      assert.equal((await nextReceipt(stream)).receipt.state, 'queued');
      await receipts.claim(owner);
      assert.equal((await nextReceipt(stream)).receipt.state, 'running');
      await receipts.settle(owner, id, { kind: 'blocked' }, { id: 'exact', question: 'Approve?' });
      assert.equal((await nextReceipt(stream)).receipt.gate.id, 'exact');
    } finally {
      await stream.cancel();
    }
    const current = await api(new Request(address.url));
    assert.equal((await current.json()).receipt.id, id);
  },
);

async function nextReceipt(stream: ReadableStreamDefaultReader<Uint8Array>) {
  const frame = await stream.read();
  assert.ok(frame.value);
  const data = /^data: (.+)$/m.exec(new TextDecoder().decode(frame.value))?.[1];
  assert.ok(data);
  return JSON.parse(data);
}

test(
  'a retained approval can only be resumed by its pinned Host image',
  { skip: !connectionString },
  async (t) => {
    const { database, remote, revision } = await fixture(t);
    const requests = new WorkflowRequests(database);
    const operator = { remote, principal: 'isolated-operator' };
    const runtime = { image: 'sha256:' + 'a'.repeat(64), base: 'sha256:' + 'b'.repeat(64) };
    const owner = { remote, worker: 'pinned-host', revision, runtime };
    const id = randomUUID();
    await requests.submit(operator, id, { command: 'task_plan' }, revision);
    assert.equal((await requests.claim(owner))?.id, id);
    const gate = { id: 'gate', question: 'Approve?' };
    await requests.settle(owner, id, { kind: 'blocked' }, gate);
    await requests.answer(operator, id, gate.id, 'aproove');
    assert.equal((await requests.claim(owner))?.reply, 'aproove');
    await requests.settle(owner, id, { kind: 'blocked' }, gate);
    await requests.answer(operator, id, 'gate', 'approve');
    const changed = { ...owner, runtime: { ...runtime, image: 'sha256:' + 'c'.repeat(64) } };
    await assert.rejects(requests.claim(changed), /pinned Host image/);
    assert.equal((await requests.claim(owner))?.id, id);
  },
);

test(
  'A deferred admission preserves the answered gate across worker replacement',
  { skip: !connectionString },
  verifyAdmissionHold,
);
test(
  'A cancellation releases the assigned worker without reviving a deferred receipt',
  { skip: !connectionString },
  verifyAdmissionCancellation,
);
