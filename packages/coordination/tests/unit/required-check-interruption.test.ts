import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from 'pg';
import { WorkflowRequests, type Journal } from '../../src/index.js';
import {
  RequiredCheckFixture,
  assignment,
  requiredChecks,
  type CheckAssignment,
  type CheckResult,
} from '../fixtures/required-check.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['postgresql'] } as const;

type Snapshot = { result: CheckResult; pending: CheckAssignment; run: number; execution: string };

test('CO-31 killed worker preserves the original receipt and exclusive parent reservation', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url)
    return t.skip(
      'Isolated PostgreSQL fixture unavailable; behavioral proof requires a controlled run',
    );
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const owner = { remote: fixture.project, worker: randomUUID(), request: randomUUID() };
  const request = { command: 'task_run' };
  await fixture.requests.submit(
    fixture.caller,
    owner.request,
    request,
    'required-check-test-candidate',
  );
  requiredChecks(fixture.requests);
  const snapshot = await interrupt(url, owner);
  const receipt = await fixture.requests.read(fixture.caller, owner.request);
  assert.equal(receipt.state, 'running');
  assert.equal(receipt.execution, snapshot.execution);
  await reserved(fixture);
  await recover(fixture, owner, snapshot);
  assert.deepEqual((await fixture.requests.read(fixture.caller, owner.request)).request, request);
  await reserved(fixture);
  await fixture.reclaim(owner, { ...snapshot, goal: 'Exclusive required-check parent' });
  await reserved(fixture);
});

/** Kill only the child we launched, after its actual committed contribution and pending assignment. */
async function interrupt(
  url: string,
  owner: { remote: string; worker: string; request: string },
): Promise<Snapshot> {
  const path = fileURLToPath(new URL('../fixtures/required-check-worker.js', import.meta.url));
  const child = fork(path, [url, owner.remote, owner.worker, owner.request]);
  try {
    const snapshot = await new Promise<Snapshot>((resolve, reject) => {
      child.once('message', (message) => resolve(message as Snapshot));
      child.once('error', reject);
      child.once('exit', (code, signal) =>
        reject(new Error('Worker exited before crash window: ' + code + '/' + signal)),
      );
    });
    const exited = once(child, 'exit');
    assert.equal(child.kill('SIGKILL'), true);
    assert.deepEqual(await exited, [null, 'SIGKILL']);
    return snapshot;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
}

/** Admission remains unavailable even after child completion and Host claim recovery. */
async function reserved(fixture: RequiredCheckFixture) {
  assert.equal(await fixture.requests.acceptsIndependentTask(fixture.caller), false);
  await assert.rejects(
    () =>
      fixture.requests.submit(
        fixture.caller,
        randomUUID(),
        { command: 'task_run', goal: 'Unrelated competitor' },
        'required-check-test-candidate',
      ),
    /unavailable|busy/,
  );
}

/** Reopen through an independent connection and fence departed completion without losing evidence. */
async function recover(
  fixture: RequiredCheckFixture,
  owner: { remote: string; worker: string; request: string },
  snapshot: Snapshot,
) {
  const database = new Client({ connectionString: fixture.url });
  await database.connect();
  try {
    const requests = new WorkflowRequests(database);
    const api = requiredChecks(requests);
    assert.deepEqual(await api.requiredChecks(fixture.caller, owner.request), [snapshot.result]);
    assert.equal(await requests.recover(owner, (worker) => worker === owner.worker), true);
    const receipt = await requests.read(fixture.caller, owner.request);
    assert.equal(receipt.state, 'queued');
    assert.equal(receipt.execution, snapshot.execution);
    assert.equal(receipt.outcome, null);
    await assert.rejects(() =>
      api.completeRequiredCheck(owner, {
        assignment: snapshot.pending,
        outcome: { kind: 'passed', exit: 0 },
        artifacts: [],
      }),
    );
    assert.deepEqual(await api.requiredChecks(fixture.caller, owner.request), [snapshot.result]);
  } finally {
    await database.end();
  }
}

test('CO-31 retained check completes after Host claim release without releasing parent admission', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url)
    return t.skip(
      'Isolated PostgreSQL fixture unavailable; behavioral proof requires a controlled run',
    );
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const active = await waitingParent(fixture);
  await reserved(fixture);
  await releasedCompletion(fixture, active.owner, active.result);
  await reserved(fixture);
  const connection = new Client({ connectionString: url });
  await connection.connect();
  try {
    const reopened = new WorkflowRequests(connection);
    assert.deepEqual(await reopened.requiredChecks(fixture.caller, active.owner.request), [
      active.result,
    ]);
    assert.deepEqual(await reopened.read(fixture.caller, active.owner.request), active.waiting);
  } finally {
    await connection.end();
  }
});

/** Release only the Host claim after retaining the check assignment on an exclusive parent. */
async function waitingParent(fixture: RequiredCheckFixture, deliberate = true) {
  const owner = { remote: fixture.project, worker: randomUUID(), request: randomUUID() };
  await fixture.requests.submit(
    fixture.caller,
    owner.request,
    { command: 'task_run' },
    'required-check-test-candidate',
  );
  assert.equal(
    (await fixture.requests.claim({ ...owner, revision: 'required-check-test-candidate' }))?.id,
    owner.request,
  );
  const journal = fixture.journal(owner, 'Waiting required-check parent');
  await fixture.requests.bind(owner, owner.request, journal.taskID);
  const input = assignment(owner.request, journal);
  assert.deepEqual(await fixture.requests.assignRequiredCheck(owner, input), input);
  const result = {
    assignment: input,
    outcome: { kind: 'passed', exit: 0 },
    artifacts: ['evidence/released-check-stdout.log', 'evidence/released-check-stderr.log'],
  };
  const waiting = await releaseParent(fixture, owner, journal, input, deliberate);
  return { owner, result, waiting };
}

/** Retain the gate and admission while making the original Host claim unavailable. */
async function releaseParent(
  fixture: RequiredCheckFixture,
  owner: { remote: string; worker: string; request: string },
  journal: Journal,
  input: CheckAssignment,
  deliberate: boolean,
) {
  const gate = { id: randomUUID(), question: 'Await the retained required check' };
  const outcome = { kind: 'blocked', reason: 'Required check pending' };
  if (deliberate) await fixture.requests.releaseRequiredCheck(owner, input, gate);
  else await fixture.requests.settle(owner, owner.request, outcome, gate);
  journal.close();
  const waiting = await fixture.requests.read(fixture.caller, owner.request);
  assert.equal(waiting.state, 'waiting');
  assert.equal(waiting.id, owner.request);
  assert.equal(waiting.execution, input.execution);
  assert.equal(waiting.revision, 'required-check-test-candidate');
  assert.deepEqual(waiting.request, { command: 'task_run' });
  assert.deepEqual(waiting.gate, gate);
  assert.deepEqual(waiting.outcome, outcome);
  assert.equal(
    await fixture.requests.claim({ ...owner, worker: randomUUID(), revision: waiting.revision }),
    undefined,
  );
  return waiting;
}

/** A released Host is distinct from the retained check attempt; only that attempt may complete once. */
async function releasedCompletion(
  fixture: RequiredCheckFixture,
  owner: { remote: string; worker: string; request: string },
  result: CheckResult,
) {
  const connection = new Client({ connectionString: fixture.url });
  await connection.connect();
  try {
    const requests = new WorkflowRequests(connection);
    await assert.rejects(() =>
      requests.completeRequiredCheck({ ...owner, worker: randomUUID() }, result),
    );
    await assert.rejects(() =>
      requests.completeRequiredCheck(owner, {
        ...result,
        assignment: { ...result.assignment, attempt: randomUUID() },
      }),
    );
    assert.deepEqual(await requests.requiredChecks(fixture.caller, owner.request), []);
    await assert.doesNotReject(
      () => requests.completeRequiredCheck(owner, result),
      'CO-31: retained check attempt must complete after Host claim release',
    );
    await assert.rejects(() => requests.completeRequiredCheck(owner, result));
    assert.deepEqual(await requests.requiredChecks(fixture.caller, owner.request), [result]);
  } finally {
    await connection.end();
  }
}

test('CO-31 ordinary waits and answered release gates do not retain check authority', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url) return t.skip('Isolated PostgreSQL fixture unavailable; controlled proof required');
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const ordinary = await waitingParent(fixture, false);
  await assert.rejects(() =>
    fixture.requests.completeRequiredCheck(ordinary.owner, ordinary.result),
  );
  assert.deepEqual(
    await fixture.requests.requiredChecks(fixture.caller, ordinary.owner.request),
    [],
  );
  await reserved(fixture);
  const answered = new RequiredCheckFixture(url);
  t.after(() => answered.close());
  await answered.open();
  const released = await waitingParent(answered);
  const gate = released.waiting.gate;
  assert.ok(gate);
  await answered.requests.answer(answered.caller, released.owner.request, gate.id, 'Continue');
  await assert.rejects(() =>
    answered.requests.completeRequiredCheck(released.owner, released.result),
  );
  assert.deepEqual(
    await answered.requests.requiredChecks(answered.caller, released.owner.request),
    [],
  );
  await reserved(answered);
});
