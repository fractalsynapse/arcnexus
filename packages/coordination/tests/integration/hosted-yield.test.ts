import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { Client } from 'pg';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import type {
  RefinementYieldBoundary,
  RefinementYieldAcknowledgment,
} from '../../../workflow/src/index.js';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

type Owner = { remote: string; worker: string; request: string };
type YieldRequests = WorkflowRequests & {
  acknowledgeYield?: (
    owner: Owner,
    boundary: RefinementYieldBoundary,
  ) => Promise<RefinementYieldAcknowledgment | undefined>;
};

/** Demand the accepted capability on the real service, without substituting a fake handler. */
function acknowledgment(requests: WorkflowRequests) {
  const service: YieldRequests = requests;
  assert.equal(
    typeof service.acknowledgeYield,
    'function',
    'Coordination must expose durable yield acknowledgment through WorkflowRequests',
  );
  return service.acknowledgeYield!.bind(service);
}

test('the existing receipt service provides the cooperative acknowledgment operation', () => {
  acknowledgment(new WorkflowRequests(new Client()));
});

const databaseOptions = {
  skip: !url && 'ARC_TEST_DATABASE_URL is unavailable; no PostgreSQL criterion is established',
};

const inventory: Extract<
  RefinementYieldBoundary['continuation']['inventory'],
  { kind: 'captured' }
> = {
  kind: 'captured',
  identity: '',
  goals: [
    { id: 'first', priority: 1, body: 'First approved goal' },
    {
      id: 'second',
      priority: 2,
      body: 'Second approved goal\nPreserve this qualification.',
    },
  ],
};

/** Build the canonical completed-goal shape with a distinguishable pinned inventory. */
function boundary(invocation: string, admission: string, child: string): RefinementYieldBoundary {
  return {
    invocation,
    admission,
    completed: { kind: 'goal', round: '2', goal: 0 },
    child: {
      identity: child,
      outcome: {
        kind: 'satisfied',
        commit: 'goal:revision',
        summary: 'Measured first goal',
        evidence: ['goal:complete'],
      },
    },
    continuation: {
      total: '3',
      round: '2',
      position: { phase: 'Run', goal: 1 },
      inventory,
    },
    reconciliation: ['effects:goal:reconciled'],
  };
}

/** Initialize a real cutover, claimed foreground receipt and retained successful child. */
async function running(t: Parameters<typeof fixture>[0]) {
  const state = await fixture(t);
  const initial = state.sqlite.admit(state.project, 'Initialize cooperative yield');
  assert.ok(initial instanceof Journal);
  initial.finish({ kind: 'satisfied' });
  initial.close();
  await state.setup.cutover(state.directory, state.project);
  const requests = new WorkflowRequests(state.database);
  const caller = { remote: state.project, principal: 'operator' };
  const id = randomUUID();
  await requests.submit(caller, id, { command: 'refine', rounds: '3' }, 'revision');
  const owner = { remote: state.project, worker: randomUUID(), request: id };
  assert.ok(await requests.claim({ ...owner, revision: 'revision' }));
  const coordination = hosted(owner);
  const journal = coordination.admit(state.project, 'Continuous refinement', true, 'refine', true);
  assert.ok(journal instanceof Journal);
  await requests.bind(owner, id, journal.taskID);
  t.after(() => journal.close());
  const round = coordination.round(
    state.project,
    () => JSON.stringify(inventory.goals),
    `refine:${journal.taskID}:2`,
  );
  const captured = { ...inventory, identity: String(round.id) };
  return { ...state, requests, caller, owner, journal, coordination, captured, round };
}

/** Retain the successful child before parent acknowledgment, without finishing the parent. */
function completeChild(journal: Journal, admission: string, captured: typeof inventory) {
  const child = journal.child('First approved goal', 'refine:round:2:goal:first');
  assert.ok(child instanceof Journal);
  const selected = boundary(journal.taskID, admission, child.taskID);
  selected.continuation.inventory = captured;
  child.finish(selected.child.outcome);
  child.close();
  return selected;
}

test(
  'committed yield replays after reopen and fences the released writer',
  databaseOptions,
  async (t) => {
    const { requests, caller, owner, journal, captured } = await running(t);
    const selected = completeChild(journal, owner.request, captured);
    const focused = await focusedRequest(requests, caller, 'Repair browser receipt acceptance');
    const accepted = await acknowledgment(requests)(owner, selected);
    assert.ok(accepted, 'Ready focused work must permit a reconciled completed-goal yield');
    assert.deepEqual(accepted.boundary, selected);
    assert.ok(accepted.receipt);
    assert.ok(accepted.evidence.length);
    assert.throws(() => journal.record({ stale: 'after committed yield' }));
    journal.close();
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = new WorkflowRequests(peer);
    assert.deepEqual(await acknowledgment(reopened)(owner, selected), accepted);
    const retained = await reopened.read(caller, owner.request);
    assert.equal(retained.id, owner.request);
    assert.notEqual(retained.state, 'finished', 'Yield must not settle the logical invocation');
    assert.equal(retained.outcome, null, 'Yield must not manufacture a terminal outcome');
    assert.ok(
      await reopened.claim({ ...owner, request: focused.id, revision: 'revision' }),
      'The released worker must be available to eligible focused work',
    );
    await reopened.settle(owner, focused.id, { kind: 'satisfied' });
    await resumeYield(t, reopened, owner, selected, accepted);
  },
);

test(
  'ineligible boundaries retain the original claim and journal writer',
  databaseOptions,
  async (t) => {
    const { requests, caller, owner, journal, captured } = await running(t);
    const selected = completeChild(journal, owner.request, captured);
    assert.equal(
      await acknowledgment(requests)(owner, selected),
      undefined,
      'No ready focused work means no cooperative release',
    );
    await focusedRequest(requests, caller, 'Required focused repair');
    const active = journal.child('Unfinished child', 'active-child');
    assert.ok(active instanceof Journal);
    assert.equal(
      await acknowledgment(requests)(owner, selected),
      undefined,
      'An active child prevents release even when another boundary reports success',
    );
    active.record({ progress: 'still owns writer' });
    active.finish({ kind: 'cancelled', reason: 'Fixture cleanup', evidence: [] });
    active.close();
    journal.record({ progress: 'refused yields retain writer' });
    assert.equal((await requests.read(caller, owner.request)).state, 'running');
  },
);

test('foreign or unreconciled boundaries do not release a writer', databaseOptions, async (t) => {
  const { requests, caller, owner, journal, captured } = await running(t);
  const selected = completeChild(journal, owner.request, captured);
  await requests.submit(
    caller,
    randomUUID(),
    { command: 'task_run', goal: 'Identity validation repair' },
    'revision',
  );
  assert.equal(
    await acknowledgment(requests)(owner, { ...selected, admission: randomUUID() }),
    undefined,
  );
  assert.equal(
    await acknowledgment(requests)(owner, { ...selected, invocation: 'foreign' }),
    undefined,
  );
  assert.equal(
    await acknowledgment(requests)(owner, { ...selected, reconciliation: [] }),
    undefined,
  );
  journal.record({ progress: 'invalid boundaries retain writer' });
  assert.equal((await requests.read(caller, owner.request)).state, 'running');
});

/** Reclaim the same receipt and inspect canonical history and inventory on the new attempt. */
async function resumeYield(
  t: Parameters<typeof fixture>[0],
  requests: WorkflowRequests,
  owner: Owner,
  selected: RefinementYieldBoundary,
  accepted: RefinementYieldAcknowledgment,
) {
  const next = { ...owner, worker: randomUUID() };
  const claim = await requests.claim({ ...next, revision: 'revision' });
  assert.ok(claim);
  assert.equal(claim.execution, selected.invocation);
  assert.deepEqual(claim.request, { command: 'refine', rounds: '3' });
  const coordination = hosted(next);
  const journal = coordination.admit(owner.remote, 'Continuous refinement', true, 'refine', true);
  assert.ok(journal instanceof Journal);
  t.after(() => journal.close());
  assert.equal(journal.taskID, selected.invocation);
  assert.ok(journal.retained);
  assert.ok(
    journal.retained.events.some(
      (event) => isDeepStrictEqual(event, { yield: accepted }),
    ),
  );
  assertPinnedRound(coordination, owner, journal, selected);
  assert.deepEqual(await acknowledgment(requests)(owner, selected), accepted);
}

test(
  'nested successful child from an earlier parent attempt remains eligible',
  databaseOptions,
  async (t) => {
    const { requests, caller, owner, journal, captured, coordination } = await running(t);
    const run = journal.child('Run retained inventory', 'refine:round:2:Run');
    assert.ok(run instanceof Journal);
    const selected = completeChild(run, owner.request, captured);
    selected.invocation = journal.taskID;
    run.finish({ kind: 'cancelled', reason: 'Interrupted after successful goal', evidence: [] });
    journal.close();
    assert.ok(await requests.recover(owner, (worker) => worker === owner.worker));
    assert.ok(await requests.claim({ ...owner, revision: 'revision' }));
    const resumed = coordination.admit(owner.remote, 'Continuous refinement', true, 'refine', true);
    assert.ok(resumed instanceof Journal);
    t.after(() => resumed.close());
    assert.equal(resumed.taskID, selected.invocation);
    assert.ok(
      resumed
        .childTimeline('Run retained inventory', 'refine:round:2:Run')
        .some(
          (event) =>
            event.taskID === selected.child.identity &&
            isDeepStrictEqual(event.observation, { outcome: selected.child.outcome }),
        ),
    );
    await focusedRequest(requests, caller, 'Focused repair');
    const accepted = await acknowledgment(requests)(owner, selected);
    assert.ok(accepted, 'Retained nested success must survive a parent attempt boundary');
    assert.deepEqual(accepted.boundary, selected);
  },
);

test(
  'pending and landed staging effects prevent cooperative release',
  databaseOptions,
  async (t) => {
    const { requests, caller, owner, journal, captured } = await running(t);
    const selected = completeChild(journal, owner.request, captured);
    await focusedRequest(requests, caller, 'Focused repair');
    await journal.withStagingIntegration(async (lease) => {
      await lease.begin();
      assert.equal(await acknowledgment(requests)(owner, selected), undefined);
      const landing = stagingLanding;
      journal.record({ gitLandingConfirmed: landing.commit });
      await lease.confirmed(landing);
      assert.equal(
        await acknowledgment(requests)(owner, selected),
        undefined,
        'Confirmed but unverified staging must retain the writer',
      );
      const failure = 'required-check-failed';
      journal.record({ stagingCheckFailure: { landing, identity: failure } });
      await lease.failed(landing, failure);
      assert.equal(
        await acknowledgment(requests)(owner, selected),
        undefined,
        'A failed landing is still unresolved',
      );
      assert.equal((await lease.barrier('staging'))?.failure, failure);
    });
    journal.record({ retained: 'staging barriers preserve ownership' });
  },
);

/** Construct the same receipt-bound public backend for initial and resumed attempts. */
function hosted(owner: Owner) {
  return hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    request: owner.request,
    connectionString: url!,
    exclusivePublication: true,
  });
}

/** Admit focused work through the public receipt service with immutable input. */
function focusedRequest(
  requests: WorkflowRequests,
  caller: { remote: string; principal: string },
  goal: string,
) {
  return requests.submit(caller, randomUUID(), { command: 'task_run', goal }, 'revision');
}

const stagingLanding = {
  target: 'staging',
  commit: 'landed',
  parent: 'base',
  tree: 'tree',
  issue: '809',
  review: 'review',
  policy: 'required',
};

/** Reject recapture or mutation of the retained round's identity and complete ordered bytes. */
function assertPinnedRound(
  coordination: ReturnType<typeof hosted>,
  owner: Owner,
  journal: Journal,
  selected: RefinementYieldBoundary,
) {
  const round = coordination.round(
    owner.remote,
    () => assert.fail('Must reuse pinned inventory'),
    `refine:${journal.taskID}:2`,
  );
  assert.equal(selected.continuation.inventory.kind, 'captured');
  assert.ok(selected.continuation.inventory.kind === 'captured');
  assert.equal(String(round.id), selected.continuation.inventory.identity);
  assert.equal(round.inventory, JSON.stringify(inventory.goals));
}

test('altered pinned inventory and cursor cannot authorize release', databaseOptions, async t => {
  const { requests, caller, owner, journal, captured } = await running(t);
  const selected = completeChild(journal, owner.request, captured);
  await focusedRequest(requests, caller, 'Validate continuation');
  const original = selected.continuation;
  const invalid = [
    { ...original, position: { phase: 'Run' as const, goal: 0 } },
    { ...original, inventory: { ...captured, identity: 'foreign-round' } },
    { ...original, inventory: { ...captured, goals: [...captured.goals].reverse() } },
  ];
  for (const continuation of invalid) {
    assert.equal(await acknowledgment(requests)(owner, { ...selected, continuation }), undefined);
    journal.record({ refused: continuation });
  }
  assert.equal((await requests.read(caller, owner.request)).state, 'running');
});
