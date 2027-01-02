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

export const suite = {
  owner: 'coordination',
  level: 'unit',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

// The original operator red at 608a367d remains evidence. These contract-shaped
// calls reject implementations that merely add method names without retaining facts.
test('CO-30–CO-32 required checks retain identity, fence completion and reopen after worker loss', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url)
    return t.skip(
      'Isolated PostgreSQL fixture unavailable; behavioral proof requires a controlled run',
    );
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const active = await fixture.admit('Required-check persistence regression');
  const sibling = await fixture.admit('Independent sibling retains its own state');
  const api = requiredChecks(fixture.requests);
  const input = assignment(active.receipt.id, active.journal);
  await observePending(t, fixture, active, input);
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
  const changes = mismatches(result);
  for (const change of changes) {
    await assert.rejects(
      () =>
        api.completeRequiredCheck(owner, {
          ...result,
          assignment: { ...result.assignment, ...change },
        }),
      'CO-31: mismatched context must not authorize continuation',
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
      'CO-31: duplicate completion must have one winner',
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
  await fixture.reclaim(active.owner, {
    execution: active.journal.taskID,
    run: active.journal.run,
    goal: active.journal.goal,
  });
  await assert.rejects(
    () => requiredChecks(fixture.requests).completeRequiredCheck(active.owner, completed(pending)),
    'CO-32: departed ownership cannot complete an uncertain check',
  );
  assert.deepEqual(
    await requiredChecks(fixture.requests).requiredChecks(fixture.caller, active.receipt.id),
    [result],
    'CO-32: uncertain work must not become success',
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

/** Enumerate independent context changes that must never inherit the captured check authority. */
function mismatches(result: CheckResult) {
  return [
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
        input: 'foreign',
      },
    },
  ];
}

test('CO-33 scope pending history and reject inconsistent evidence before release', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url) return t.skip('Requires isolated PostgreSQL');
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const { owner, journal } = await fixture.admit('Scoped contribution history');
  const input = assignment(owner.request, journal);
  const api = fixture.requests;
  await assert.rejects(
    api.releaseRequiredCheck(owner, input, { id: 'unassigned', question: 'Wait?' }),
  );
  await api.assignRequiredCheck(owner, input);
  await assert.rejects(api.assignRequiredCheck(owner, { ...input, id: randomUUID() }));
  const history = (caller: typeof fixture.caller) =>
    api.requiredCheckHistory(caller, owner.request);
  for (const key of ['principal', 'remote'])
    await assert.rejects(history({ ...fixture.caller, [key]: randomUUID() }));
  const result = completed(input);
  await assert.rejects(
    api.completeRequiredCheck(owner, { ...result, outcome: { kind: 'passed', exit: 1 } }),
  );
  assert.deepEqual(await history(fixture.caller), [
    { assignment: input, released: false, result: null },
  ]);
});

test('CO-32 racing workers cannot replace an unresolved command with a different attempt', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url) return t.skip('Requires isolated PostgreSQL');
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const { owner, journal } = await fixture.admit('Competing command assignment');
  const connection = new Client({ connectionString: url });
  await connection.connect();
  t.after(() => connection.end());
  const peer = new WorkflowRequests(connection);
  const outcomes = await Promise.allSettled(
    [fixture.requests, peer].map((api) =>
      api.assignRequiredCheck(owner, assignment(owner.request, journal)),
    ),
  );
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal((await peer.claimedRequiredChecks(owner)).length, 1);
  await assert.rejects(peer.claimedRequiredChecks({ ...owner, worker: randomUUID() }));
});

async function observePending(
  t: import('node:test').TestContext,
  fixture: RequiredCheckFixture,
  active: Awaited<ReturnType<RequiredCheckFixture['admit']>>,
  input: CheckAssignment,
) {
  const api = requiredChecks(fixture.requests);
  assert(!Object.hasOwn(active.receipt, 'pendingCheck'));
  const notices = await fixture.requests.watchReceipts(
    fixture.project,
    t.signal,
    active.receipt.id,
  );
  let notified = false;
  void notices.next().then(
    () => {
      notified = true;
    },
    () => {},
  );
  assert.deepEqual(await api.assignRequiredCheck(active.owner, input), input);
  const pendingReceipt = await fixture.requests.read(fixture.caller, active.receipt.id);
  assert(notified, 'waiting receipt must wake its subscriber');
  assert.deepEqual(pendingReceipt.pendingCheck, {
    owner: input.owner,
    activity: input.activity,
    command: input.check.command,
    provider: input.provider,
  });
}

test('CO-32 independent milestones may verify the same command without releasing each other', async (t) => {
  const url = process.env.ARC_TEST_DATABASE_URL;
  if (!url) return t.skip('Requires isolated PostgreSQL');
  const fixture = new RequiredCheckFixture(url);
  t.after(() => fixture.close());
  await fixture.open();
  const { owner, journal } = await fixture.admit('Two API contributions');
  const create = (milestone: string) => ({ ...assignment(owner.request, journal), milestone });
  const [left, right] = [create('a'.repeat(64)), create('b'.repeat(64))] as const;
  const api = fixture.requests;
  await Promise.all([left, right].map((input) => api.assignRequiredCheck(owner, input)));
  await assert.rejects(
    api.assignRequiredCheck(owner, create(left.milestone)),
    /pending required check/,
  );
  await finishSibling(api, owner, left, right);
  const history = await api.claimedRequiredChecks(owner);
  assert.deepEqual(
    history.filter((entry) => entry.assignment.id === left.id),
    [{ assignment: left, result: null, released: false }],
  );
});

async function finishSibling(
  api: WorkflowRequests,
  owner: Parameters<WorkflowRequests['completeRequiredCheck']>[0],
  left: CheckAssignment,
  right: CheckAssignment,
) {
  const result = {
    assignment: right,
    outcome: { kind: 'passed' as const, exit: 0 },
    artifacts: ['right.log'],
  };
  await assert.rejects(
    api.completeRequiredCheck(owner, {
      ...result,
      assignment: { ...right, milestone: left.milestone },
    }),
    /mismatched/,
  );
  await api.completeRequiredCheck(owner, result);
}
