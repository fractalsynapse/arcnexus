import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Context } from 'cordis';
import type { TestContext } from 'node:test';
import {
  hostedProjectCoordination,
  Journal,
  readImportedTimeline,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { runHostedRequest } from '../../src/index.js';
import { commands, connectionString, fixture } from './hosted-workflow.js';

const goal = 'Preserve the reviewed staging continuation';
const reply = 'Approve this proposal only.\n\n  Keep the original evidence.\n';
const question = { scope: 'staging-review', question: 'Approve the retained proposal?' };
const gate = {
  id: textDigest(JSON.stringify([question.scope, question.question])),
  question: question.question,
};
const cursor = { position: { completed: 1, accepted: ['capture'], activities: { review: 2 } } };
const hold = {
  kind: 'blocked',
  resume: 'staging',
  reason: 'Controlled staging refresh is unavailable',
  evidence: [],
} as const;

type Assignment = Parameters<typeof runHostedRequest>[2] & { request: string };
type RunTask = Context['commands']['runTask'];

/** Exercise the real receipt store with command results controlled at the public dispatch seam. */
async function setup(t: TestContext, task: string) {
  const { database, project, remote, revision } = await fixture(t);
  const requests = new WorkflowRequests(database);
  const operator = { remote, principal: 'isolated-operator' };
  const owner = {
    remote,
    revision,
    directory: project.root,
    worker: randomUUID(),
    request: randomUUID(),
  };
  const signal = new AbortController().signal;
  const worker = await commands(project, remote, owner.request);
  await submit(requests, operator, owner, task);
  const run = (assignment: Assignment, runTask: RunTask) =>
    runHostedRequest(requests, { ...worker, runTask }, assignment, signal);
  return { database, operator, owner, requests, run };
}

type Harness = Awaited<ReturnType<typeof setup>>;

async function submit(
  requests: WorkflowRequests,
  operator: Harness['operator'],
  owner: Assignment,
  task: string,
) {
  await requests.submit(
    operator,
    owner.request,
    { command: 'task_run', goal: task },
    owner.revision,
  );
}

function openJournal(owner: Assignment) {
  const coordination = hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    request: owner.request,
    exclusivePublication: true,
    connectionString: connectionString!,
  });
  const journal = coordination.admit(owner.remote, goal, true, coordination.receiptScope());
  assert(journal instanceof Journal);
  return journal;
}

async function seedAnsweredGate({ requests, operator, owner }: Harness) {
  const claim = await requests.claim(owner);
  assert.equal(claim?.id, owner.request);
  assert.equal(typeof claim.submittedAt, 'number');
  const journal = openJournal(owner);
  try {
    const checkpoint = journal.record(cursor);
    journal.finish({ kind: 'blocked', reason: question.question, evidence: [] });
    await requests.bind(owner, owner.request, journal.taskID);
    await requests.settle(owner, owner.request, { kind: 'blocked' }, gate);
    await requests.answer(operator, owner.request, gate.id, reply);
    return { execution: journal.taskID, checkpoint, submittedAt: claim.submittedAt };
  } finally {
    journal.close();
  }
}

type Retained = Awaited<ReturnType<typeof seedAnsweredGate>>;

async function retryHeld({ requests, operator, owner }: Harness, siblingID: string) {
  const held = await requests.read(operator, owner.request);
  assert.equal(held.state, 'waiting');
  assert.deepEqual(
    (await requests.loadAssignments(owner.remote)).map((a) => a.id),
    [siblingID],
  );
  assert.equal(await requests.claim({ ...owner, worker: randomUUID() }), undefined);
  await assert.rejects(
    requests.answer(operator, owner.request, gate.id, 'replace'),
    /no longer open/,
  );
  const checkpoint = await requests.retryCheckpoint(operator, held);
  assert(checkpoint);
  assert.equal((await requests.queueRetry(operator, checkpoint))?.state, 'queued');
  assert.equal(await requests.queueRetry(operator, checkpoint), undefined);
}

export async function verifyAdmissionHold(t: TestContext) {
  const host = await setup(t, goal);
  const { requests, operator, owner, run } = host;
  const saved = await seedAnsweredGate(host);
  const sibling = { ...owner, request: randomUUID() };
  await submit(requests, operator, sibling, 'Leave the sibling receipt queued');
  const siblingBefore = await requests.read(operator, sibling.request);

  assert.equal(await run(owner, async () => hold), true);
  await verifyHeldReceipt(host, saved);
  await retryHeld(host, sibling.request);
  const replacement = { ...owner, worker: randomUUID() };
  const outcome = {
    kind: 'satisfied',
    commit: owner.revision,
    summary: 'Resumed reviewed work',
    evidence: [],
  } as const;
  assert.equal(await run(replacement, resumeTask(host, replacement, saved, outcome)), true);
  assert.partialDeepStrictEqual(await requests.read(operator, owner.request), {
    id: owner.request,
    execution: saved.execution,
    state: 'finished',
    gate: null,
    outcome,
  });
  assert.deepEqual(await requests.read(operator, sibling.request), siblingBefore);
  assert.equal(await run(sibling, async () => outcome), true);
}

async function verifyHeldReceipt(
  { database, operator, owner, requests }: Harness,
  saved: Retained,
) {
  const receipt = await requests.read(operator, owner.request);
  assert.notEqual(
    receipt.state,
    'finished',
    'Pre-activation deferral: staging hold finished the answered receipt',
  );
  assert.partialDeepStrictEqual(receipt, { id: owner.request, execution: saved.execution, gate });
  assert.equal(await requests.cancelled(owner, owner.request), true);
  const journal = await readImportedTimeline(database, owner.remote, saved.execution);
  assert.deepEqual(
    journal.events.find(({ sequence }) => sequence === saved.checkpoint.sequence),
    saved.checkpoint,
  );
}

function resumeTask(
  { requests, operator, owner }: Harness,
  replacement: Assignment,
  saved: Retained,
  outcome: Awaited<ReturnType<RunTask>>,
): RunTask {
  return async (input, observer, signal) => {
    assert.equal(input.goal, goal);
    assert.equal(input.scope, 'hosted:' + owner.request);
    const running = await requests.read(operator, owner.request);
    await assert.rejects(requests.settle(owner, owner.request, outcome), /ownership was lost/);
    assert.deepEqual(await requests.read(operator, owner.request), running);
    assert.equal(observer.submittedAt, saved.submittedAt);
    const journal = openJournal(replacement);
    try {
      assert.equal(journal.taskID, saved.execution);
      assert.deepEqual(
        journal.timeline().find(({ sequence }) => sequence === saved.checkpoint.sequence),
        saved.checkpoint,
      );
      assert.equal(await observer.answer!(question.question, signal, question), reply);
      assert.equal(await observer.answer!(question.question, signal, question), undefined);
      observer.event!(journal.finish(outcome));
      return outcome;
    } finally {
      journal.close();
    }
  };
}

export async function verifyAdmissionCancellation(t: TestContext) {
  const { operator, owner, requests, run } = await setup(t, 'Cancel active hosted work');
  const operatorReason = 'Stop this receipt only';
  assert.equal(
    await run(owner, async (_input, _observer, signal) => {
      assert.equal(signal.aborted, false);
      assert.equal((await requests.read(operator, owner.request)).state, 'running');
      await requests.cancel(operator, owner.request, operatorReason);
      if (!signal.aborted) await once(signal, 'abort');
      return { kind: 'cancelled', reason: 'Cancelled by operator', evidence: [] };
    }),
    true,
  );
  assert.partialDeepStrictEqual(await requests.read(operator, owner.request), {
    id: owner.request,
    state: 'finished',
    gate: null,
    outcome: { kind: 'cancelled', operatorReason },
  });
}
