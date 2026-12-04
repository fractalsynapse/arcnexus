import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Client } from 'pg';
import { WorkflowRequests } from '../../src/index.js';
import {
  RequiredCheckFixture,
  assignment,
  requiredChecks,
  type CheckAssignment,
  type CheckResult,
} from '../fixtures/required-check.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['postgresql'] } as const;

// The original operator red at 608a367d remains evidence. These contract-shaped
// calls reject implementations that merely add method names without retaining facts.
test('CO-29–CO-31 required checks retain identity, fence completion and reopen after worker loss', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  assert(url, 'SETUP: operator must supply isolated PostgreSQL; absence is not behavioral red');
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const active = await fixture.admit('Required-check persistence regression');
  const sibling = await fixture.admit('Independent sibling retains its own state');
  const api = requiredChecks(fixture.requests);
  const input = assignment(active.receipt.id, active.journal);
  assert.deepEqual(await api.assignRequiredCheck(active.owner, input), input);
  const result = completed(input);
  await fence(fixture, active.owner, result);
  const siblingBefore = await fixture.requests.read(fixture.caller, sibling.receipt.id);
  await duplicate(fixture, active.owner, result);
  assert.deepEqual(await api.requiredChecks(fixture.caller, active.receipt.id), [result]);
  assert.deepEqual(await fixture.requests.read(fixture.caller, sibling.receipt.id), siblingBefore);
  assert.deepEqual(await api.requiredChecks(fixture.caller, sibling.receipt.id), []);
  await recovery(fixture, active, result);
});

/** Complete artifacts and a failed observation must survive without being relabeled green. */
function completed(input: CheckAssignment): CheckResult {
  return {
    assignment: input,
    outcome: {
      kind: 'failed',
      exit: 1,
      assertion: 'intended missing behavior',
      evidence: ['stderr'],
    },
    artifacts: ['evidence/original-stdout.log', 'evidence/original-stderr.log'],
  };
}

/** Reject altered context and attempt generations before any durable success can appear. */
async function fence(
  fixture: RequiredCheckFixture,
  owner: { remote: string; worker: string; request: string },
  result: CheckResult,
) {
  const api = requiredChecks(fixture.requests);
  const changes = [
    { attempt: randomUUID() },
    { candidate: 'changed-tree' },
    { authority: 'changed-authority' },
    { fixture: randomUUID() },
    { runtime: 'different-runtime' },
    { provider: 'different-provider' },
    { execution: 'foreign-execution' },
    { receipt: randomUUID() },
    {
      check: {
        ...result.assignment.check,
        parameters: { selectors: ['foreign'], 'disposable-postgresql': false },
      },
    },
  ];
  for (const change of changes) {
    await assert.rejects(
      () =>
        api.completeRequiredCheck(owner, {
          ...result,
          assignment: { ...result.assignment, ...change },
        }),
      'CO-30: mismatched context must not authorize continuation',
    );
    assert.deepEqual(await api.requiredChecks(fixture.caller, owner.request), []);
  }
}

/** Independent clients race the same completion; exactly one may authorize continuation. */
async function duplicate(
  fixture: RequiredCheckFixture,
  owner: { remote: string; worker: string; request: string },
  result: CheckResult,
) {
  const connection = new Client({ connectionString: fixture.url });
  await connection.connect();
  try {
    const other = requiredChecks(new WorkflowRequests(connection));
    const outcomes = await Promise.allSettled([
      requiredChecks(fixture.requests).completeRequiredCheck(owner, result),
      other.completeRequiredCheck(owner, result),
    ]);
    assert.equal(
      outcomes.filter((outcome) => outcome.status === 'fulfilled').length,
      1,
      'CO-30: duplicate completion must have one winner',
    );
    assert.deepEqual(await other.requiredChecks(fixture.caller, owner.request), [result]);
  } finally {
    await connection.end();
  }
}

/** Close the actual writer before confirming departure, then rebind the original receipt. */
async function recovery(
  fixture: RequiredCheckFixture,
  active: Awaited<ReturnType<RequiredCheckFixture['admit']>>,
  result: CheckResult,
) {
  const pending = assignment(active.receipt.id, active.journal);
  await requiredChecks(fixture.requests).assignRequiredCheck(active.owner, pending);
  active.journal.close();
  await reopen(fixture, active, result);
  const replacement = { ...active.owner, worker: randomUUID() };
  assert.equal(
    (
      await fixture.requests.claim({
        ...replacement,
        revision: active.receipt.revision,
      })
    )?.id,
    active.receipt.id,
  );
  const journal = fixture.journal(replacement, active.journal.goal);
  assert.equal(journal.taskID, active.journal.taskID);
  assert.equal(journal.retained?.run, active.journal.run);
  await assert.rejects(
    () => requiredChecks(fixture.requests).completeRequiredCheck(active.owner, completed(pending)),
    'CO-31: departed ownership cannot complete an uncertain check',
  );
  assert.deepEqual(
    await requiredChecks(fixture.requests).requiredChecks(fixture.caller, active.receipt.id),
    [result],
    'CO-31: uncertain work must not become success',
  );
}

/** Fresh connection reads committed completion after response loss and recovers only the stopped owner. */
async function reopen(
  fixture: RequiredCheckFixture,
  active: Awaited<ReturnType<RequiredCheckFixture['admit']>>,
  result: CheckResult,
) {
  const connection = new Client({ connectionString: fixture.url });
  await connection.connect();
  try {
    const requests = new WorkflowRequests(connection);
    assert.deepEqual(
      await requiredChecks(requests).requiredChecks(fixture.caller, active.receipt.id),
      [result],
    );
    assert.equal(
      await requests.recover(active.owner, (worker) => worker === active.owner.worker),
      true,
    );
    const receipt = await requests.read(fixture.caller, active.receipt.id);
    assert.equal(receipt.id, active.receipt.id);
    assert.equal(receipt.execution, active.receipt.execution);
    assert.deepEqual(receipt.request, active.receipt.request);
    assert.equal(receipt.revision, active.receipt.revision);
    assert.equal(receipt.state, 'queued');
    assert.equal(receipt.outcome, null);
  } finally {
    await connection.end();
  }
}
