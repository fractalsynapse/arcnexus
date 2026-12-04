import assert from 'node:assert/strict';
import type { CapacityDecision } from '../../../../apps/launcher/src/index.js';
import { capacity } from '../../../../apps/launcher/src/index.js';
import type { HostAssignment } from '../../../../apps/launcher/src/index.js';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import {
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
  readImportedTimeline,
} from '../../src/index.js';
import type {
  RefinementYieldBoundary,
  RefinementYieldAcknowledgment,
} from '../../../workflow/src/index.js';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'hosted Refine retains completed child and pinned inventory for yield recovery',
  { skip: !url },
  async (t) => {
    const { coordination, project, root, id, caller } = await admittedRefinement(t);
    const boundary = retainedBoundary(coordination, project, root, id);
    const peer = await connect();
    t.after(() => peer.end());
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.equal(await reader.reconcileYield('operator', id, boundary), undefined);
    assert.equal((await reader.read(caller, id)).state, 'running');
    assert.deepEqual(root.childEvents('First approved goal', goalScope(root)), [
      { outcome: boundary.child.outcome },
    ]);
  },
);

const goals = [
  { id: 'first', priority: 1, body: 'First approved goal' },
  { id: 'second', priority: 2, body: 'Second approved goal' },
];

function goalScope(root: Journal) {
  return 'refine:' + root.taskID + ':round:1:goal:first';
}

function retainedBoundary(
  coordination: ReturnType<typeof hostedProjectCoordination>,
  project: string,
  root: Journal,
  admission: string,
): RefinementYieldBoundary {
  const round = coordination.round(
    project,
    () => JSON.stringify(goals),
    'refine:' + root.taskID + ':1',
  );
  const child = completedGoal(root, goals);
  assert.deepEqual(JSON.parse(round.inventory), goals);
  return {
    invocation: root.taskID,
    admission,
    completed: { kind: 'goal', round: '1', goal: 0 },
    child,
    continuation: {
      total: '3',
      round: '1',
      position: { phase: 'Run', goal: 1 },
      inventory: { kind: 'captured', identity: String(round.id), goals },
    },
    reconciliation: [],
  };
}

function assertReconciliation(value: object): asserts value is WorkflowRequests & {
  reconcileYield(
    principal: string,
    receipt: string,
    boundary: RefinementYieldBoundary,
  ): Promise<RefinementYieldAcknowledgment | undefined>;
} {
  assert(
    'reconcileYield' in value && typeof value.reconcileYield === 'function',
    'Coordination must expose settled yield reconciliation independently of the failed writer',
  );
}

async function admittedRefinement(t: TestContext) {
  const { directory, database, project, setup, sqlite } = await fixture(t);
  await cutover({ directory, database, project, setup, sqlite });
  const requests = new WorkflowRequests(database);
  const caller = { remote: project, principal: 'operator' };
  const id = randomUUID();
  await requests.submit(caller, id, { command: 'refine', rounds: '3' }, 'yield-revision');
  const owner = {
    remote: project,
    worker: randomUUID(),
    request: id,
    revision: 'yield-revision',
  };
  assert.equal((await requests.claim(owner))?.id, id);
  const coordination = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: id,
    connectionString: url!,
  });
  const root = coordination.admit(project, 'Continuous refinement', true, 'refine', true);
  assert(root instanceof Journal, 'Refine must admit an isolated receipt-scoped root');
  t.after(() => root.close());
  await requests.bind(owner, id, root.taskID);
  assert.equal((await requests.read(caller, id)).execution, root.taskID);
  return { coordination, project, root, id, caller, owner, requests };
}

async function cutover({ directory, project, setup, sqlite }: Awaited<ReturnType<typeof fixture>>) {
  const seed = sqlite.admit(project, 'Initialize yield recovery fixture');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await setup.cutover(directory, project);
}

function completedGoal(
  root: Journal,
  goals: readonly { id: string; priority: number; body: string }[],
) {
  const child = root.child(goals[0]!.body, goalScope(root));
  assert(child instanceof Journal);
  const outcome = {
    kind: 'satisfied',
    commit: 'evaluated-revision',
    summary: 'First goal verified\nSecond remains pending',
    evidence: [],
  } as const;
  child.finish(outcome);
  child.close();
  root.record({
    refinement: {
      invocation: root.taskID,
      total: '3',
      round: '1',
      phase: 'Run',
      goal: 1,
      inventory: goals,
    },
  });
  return { identity: child.taskID, outcome };
}

test(
  'committed yield replays after reclaim without retiring the replacement',
  { skip: !url },
  async (t) => {
    const state = await admittedRefinement(t);
    const { root, coordination, project, id, caller, owner, requests } = state;
    const boundary = retainedBoundary(coordination, project, root, id);
    assertAcknowledgment(root);
    const focused = await submitFocus(requests, caller, owner.revision);
    const handoff = yieldCapacity(project, id, focused, owner.revision);
    t.after(() => handoff.pool.close());
    const acknowledgment = await handoff.pool.decide(
      handoff.focused,
      (decision) => root.acknowledgeYield(boundary, decision),
      handoff.yielding,
    );
    assert(acknowledgment, 'Eligible occupied capacity must acknowledge the completed boundary');
    assert.equal((await requests.read(caller, id)).state, 'queued');
    root.close();
    const peer = await connect();
    t.after(() => peer.end());
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.deepEqual(await reader.reconcileYield('operator', id, boundary), acknowledgment);
    await requests.cancel(caller, focused);
    const resumed = await reclaimYield(state, boundary);
    t.after(() => resumed.close());
    const replacement = await reader.read(caller, id);
    assert.deepEqual(await reader.reconcileYield('operator', id, boundary), acknowledgment);
    assert.deepEqual(await reader.read(caller, id), replacement);
    await assertConflictingReplay(reader, id, boundary);
  },
);

function assertAcknowledgment(value: object): asserts value is Journal & {
  acknowledgeYield(
    boundary: RefinementYieldBoundary,
    decision: CapacityDecision,
  ): Promise<RefinementYieldAcknowledgment | undefined>;
} {
  assert(
    'acknowledgeYield' in value && typeof value.acknowledgeYield === 'function',
    'Coordination must atomically acknowledge a hosted yield through the root writer',
  );
}

async function reclaimYield(
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  boundary: RefinementYieldBoundary,
) {
  const { requests, owner, id, coordination, project, root } = state;
  assert.equal((await requests.claim(owner))?.id, id);
  const resumed = coordination.admit(project, 'Continuous refinement', true, 'refine', true);
  assert(resumed instanceof Journal);
  assert.equal(resumed.taskID, root.taskID);
  assert.notEqual(resumed.run, root.run);
  assert.deepEqual(resumed.childEvents(goals[0]!.body, goalScope(resumed)), [
    { outcome: boundary.child.outcome },
  ]);
  const round = coordination.round(
    project,
    () => assert.fail('Retained inventory must not be recaptured'),
    'refine:' + resumed.taskID + ':1',
  );
  assert.equal(boundary.continuation.inventory.kind, 'captured');
  assert(boundary.continuation.inventory.kind === 'captured');
  assert.equal(String(round.id), boundary.continuation.inventory.identity);
  assert.deepEqual(JSON.parse(round.inventory), goals);
  return resumed;
}

async function assertConflictingReplay(
  reader: WorkflowRequests & {
    reconcileYield(
      principal: string,
      receipt: string,
      boundary: RefinementYieldBoundary,
    ): Promise<RefinementYieldAcknowledgment | undefined>;
  },
  id: string,
  boundary: RefinementYieldBoundary,
) {
  const changed = structuredClone(boundary);
  changed.continuation.total = '4';
  await assert.rejects(reader.reconcileYield('operator', id, changed));
  await assert.rejects(reader.reconcileYield('another-operator', id, boundary));
}

function yieldCapacity(remote: string, receipt: string, focusedReceipt: string, revision: string) {
  const project = randomUUID();
  const image = 'sha256:' + 'a'.repeat(64);
  const identity = (receipt: string) => ({
    operator: 'operator',
    provider: 'fixture-provider',
    project,
    remote,
    receipt,
    revision,
    runtime: { image, base: image },
  });
  const yielding = identity(receipt);
  const focused = identity(focusedReceipt);
  const pool = capacity({
    identity: { operator: focused.operator, provider: focused.provider },
    signal: new AbortController().signal,
    admission: async () => true,
    assignment: async (target) => capacityAssignment(target),
    runtime: {
      dispatch: async (effect) => effect(),
      inspect: async () => ({
        compatible: true,
        available: false,
        occupants: [{ id: 'owned-refine-host', identity: yielding }],
      }),
    },
  });
  return { pool, focused, yielding };
}

async function submitFocus(
  requests: WorkflowRequests,
  caller: { remote: string; principal: string },
  revision: string,
) {
  const id = randomUUID();
  await requests.submit(
    caller,
    id,
    { command: 'task_plan', objective: 'Repair yield focus' },
    revision,
  );
  return id;
}

function capacityAssignment(target: {
  project: string;
  remote: string;
  receipt: string;
  revision: string;
  runtime: { image: string; base: string };
}): HostAssignment {
  return {
    project: target.project,
    remote: target.remote,
    request: target.receipt,
    revision: target.revision,
    checkout: '/fixture/checkout',
    storage: '/fixture/storage',
    database: '/fixture/database',
    network: 'fixture_data',
    image: { source: 'base', approvedImage: target.runtime.image, base: target.runtime.base },
  };
}

test('yield owns the writer before awaiting capacity revalidation', { skip: !url }, async (t) => {
  const state = await admittedRefinement(t);
  const { root, coordination, project, id, caller, owner, requests } = state;
  const boundary = retainedBoundary(coordination, project, root, id);
  assertAcknowledgment(root);
  const focused = await submitFocus(requests, caller, owner.revision);
  const handoff = yieldCapacity(project, id, focused, owner.revision);
  t.after(() => handoff.pool.close());
  await handoff.pool.decide(
    handoff.focused,
    (decision) => cancelDuringReentry(root, boundary, decision, () => handoff.pool.close()),
    handoff.yielding,
  );
  await assertCancelledState(state, boundary);
});

async function assertCancelledState(
  state: Awaited<ReturnType<typeof admittedRefinement>>,
  boundary: RefinementYieldBoundary,
) {
  const peer = await connect();
  try {
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.equal(await reader.reconcileYield('operator', state.id, boundary), undefined);
    assert.equal((await reader.read(state.caller, state.id)).state, 'running');
    const timeline = await readImportedTimeline(peer, state.project, state.root.taskID);
    assertUnchangedHistory(timeline.events, boundary);
    const round = state.coordination.round(
      state.project,
      () => assert.fail('Cancellation must retain the captured inventory'),
      'refine:' + state.root.taskID + ':1',
    );
    assert.deepEqual(JSON.parse(round.inventory), goals);
  } finally {
    await peer.end();
  }
}

async function cancelDuringReentry(
  root: Journal,
  boundary: RefinementYieldBoundary,
  decision: CapacityDecision,
  cancel: () => void,
) {
  assertAcknowledgment(root);
  const rejected = assert.rejects(root.acknowledgeYield(boundary, decision));
  try {
    assert.throws(() => root.assertWriter());
    assert.throws(() => root.record({ forbiddenReentry: true }));
    assert.throws(() => root.childEvents(goals[0]!.body, goalScope(root)));
  } finally {
    cancel();
  }
  await rejected;
}

function assertUnchangedHistory(
  events: Awaited<ReturnType<typeof readImportedTimeline>>['events'],
  boundary: RefinementYieldBoundary,
) {
    assert.deepEqual(
      events
        .filter((event) => event.taskID === boundary.child.identity)
        .map((event) => event.observation),
      [{ outcome: boundary.child.outcome }],
    );
    assert(
      !events.some((event) =>
        JSON.stringify(event.observation).includes('forbiddenReentry'),
      ),
    );

}
