import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from 'pg';
import { WorkflowRequests } from '../../src/index.js';
import {
  RequiredCheckFixture,
  requiredChecks,
  type CheckAssignment,
  type CheckResult,
} from '../fixtures/required-check.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['postgresql'] } as const;

type Snapshot = { result: CheckResult; pending: CheckAssignment; run: number; execution: string };

test('CO-31 killed worker preserves the original receipt and exclusive parent reservation', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  assert(url, 'SETUP: isolated PostgreSQL is required; absence is not behavioral red');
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
  const replacement = { ...owner, worker: randomUUID() };
  assert.equal(
    (await fixture.requests.claim({ ...replacement, revision: receipt.revision }))?.id,
    owner.request,
  );
  const journal = fixture.journal(replacement, 'Exclusive required-check parent');
  assert.equal(journal.taskID, snapshot.execution);
  assert.equal(journal.retained?.run, snapshot.run);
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
