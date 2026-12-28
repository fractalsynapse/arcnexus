import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import {
  hostedProjectCoordination,
  Journal,
  readImportedTimeline,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { fixture, url } from '../fixtures/hosted-coordination.js';

import * as holds from '../fixtures/runtime-holds.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'regression'],
} as const;

const revision = 'a'.repeat(40);
const previous = { image: 'sha256:' + '1'.repeat(64), base: 'sha256:' + '2'.repeat(64) };
const replacement = { image: 'sha256:' + '3'.repeat(64), base: previous.base };

test(
  'adopt a stopped Plan runtime, retain its exact approval and Retry the same receipt',
  { skip: !url },
  async (t) => {
    const { setup, database, requests, caller, owner, approval } = await failedPlan(t);
    const history = await readImportedTimeline(database, caller.remote, approval.execution);
    const adopt = setup.adoptPlanRuntime;
    await assert.rejects(adopt(caller.remote, 'b'.repeat(40), approval), /staging/i);
    await assert.rejects(
      adopt(caller.remote, revision, { ...approval, operator: 'other' }),
      /exact stopped Plan/i,
    );
    const adopted = await adopt(caller.remote, revision, approval);
    assert.deepEqual(await adopt(caller.remote, revision, approval), adopted);
    const retained = await requests.read(caller, owner.request);
    assert.deepEqual(retained.runtime, replacement);
    assert.deepEqual(
      await readImportedTimeline(database, caller.remote, approval.execution),
      history,
    );
    const checkpoint = await requests.retryCheckpoint(caller, retained);
    assert(checkpoint);
    assert.equal((await requests.queueRetry(caller, checkpoint))?.id, owner.request);
    await assert.rejects(requests.claim(owner), /pinned Host image/);
    const resumed = await requests.claim({ ...owner, runtime: replacement });
    assert.equal(resumed?.execution, approval.execution);
  },
);

test(
  'cannot adopt a Plan runtime once GitHub issue creation may have started',
  { skip: !url },
  async (t) => {
    const { setup, caller, requests, approval } = await failedPlan(t, {
      issueIntent: 'uncertain issue',
    });
    await assert.rejects(setup.adoptPlanRuntime(caller.remote, revision, approval), /publication/i);
    assert.deepEqual((await requests.read(caller, approval.receipt)).runtime, previous);
  },
);

async function runtimeFixture(t: TestContext, local = false) {
  const state = await fixture(t);
  if (local) state.project = 'file://' + state.directory;
  await cutover(state);
  const caller = { remote: state.project, principal: 'owner' };
  const requests = new WorkflowRequests(state.database);
  const owner = {
    remote: state.project,
    worker: 'host',
    request: randomUUID(),
    revision,
    runtime: previous,
  };
  return { ...state, caller, requests, owner };
}

async function failedPlan(t: TestContext, extra?: object) {
  const state = await runtimeFixture(t);
  const { caller, requests, owner } = state;
  await requests.submit(
    caller,
    owner.request,
    { command: 'task_plan', mode: 'recommend-objectives' },
    revision,
  );
  assert(await requests.claim(owner));
  const execution = recordPlan(owner, extra);
  await requests.bind(owner, owner.request, execution);
  await requests.settle(owner, owner.request, {
    kind: 'failed',
    reason: 'Plan preparation failed',
  });
  const stopped = await requests.read(caller, owner.request);
  const approval = approveReplacement(stopped, caller.principal, execution);
  return { ...state, approval };
}

function approveReplacement(
  stopped: Awaited<ReturnType<WorkflowRequests['read']>>,
  operator: string,
  execution: string,
) {
  return {
    receipt: stopped.id,
    version: stopped.version,
    revision,
    execution,
    operator,
    previous,
    replacement,
    approval: { by: 'Architect', statement: 'Adopt this replacement image for this receipt.' },
  };
}

async function cutover({ sqlite, setup, directory, project }: Awaited<ReturnType<typeof fixture>>) {
  const native = sqlite.admit(project, 'Prepare isolated project');
  assert(native instanceof Journal);
  native.finish({ kind: 'satisfied' });
  native.close();
  await setup.cutover(directory, project);
}

function runtimeJournal(owner: { remote: string; worker: string; request: string }, goal: string) {
  const journal = hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    request: owner.request,
    connectionString: url!,
    exclusivePublication: true,
  }).admit(owner.remote, goal);
  assert(journal instanceof Journal);
  return journal;
}

function recordPlan(owner: { remote: string; worker: string; request: string }, extra?: object) {
  const journal = runtimeJournal(owner, 'Align the retained objective');
  journal.record({ baseRevision: revision, hostRuntime: previous });
  journal.record({
    clarification: { answer: 'approve', evidence: ['original objective approval'] },
  });
  journal.record({
    plannerEdits: { edits: [{ path: 'objective.md', content: 'Exact approved bytes' }] },
  });
  if (extra) journal.record(extra);
  journal.finish({ kind: 'failed' });
  journal.close();
  return journal.taskID;
}

test('only a verified Architect landing can adopt a recovery Host', { skip: !url }, async (t) => {
  const { setup, caller, owner, requests, approval, landing } = await verifiedArchitect(t);
  const adopt = setup.adoptArchitectRuntime;
  await assert.rejects(adopt(caller.remote, revision, approval), /staging/i);
  await assert.rejects(
    adopt(caller.remote, landing.commit, {
      ...approval,
      landing: { ...landing, tree: revision },
    }),
    /verified/i,
  );
  await adopt(caller.remote, landing.commit, approval);
  assert.deepEqual((await requests.read(caller, owner.request)).runtime, replacement);
  assert.equal((await requests.retryIntegration(caller, owner.request)).id, owner.request);
});

test(
  'an approved but unlanded Architect delivery can recover only its acknowledged adoption',
  { skip: !url },
  async (t) => {
    const checkpoint = { head: 'c'.repeat(40), branch: '4-task' };
    const proposal = 'e'.repeat(64);
    const { setup, caller, owner, requests, approval } = await verifiedArchitect(t, {
      proposal,
      checkpoint,
    });
    const adopt = setup.adoptArchitectRuntime;
    for (const change of [
      { proposal: 'b'.repeat(64) },
      { checkpoint: { ...checkpoint, branch: 'other' } },
      { version: '0' },
    ])
      await assert.rejects(adopt(caller.remote, revision, { ...approval, ...change }));
    await assert.rejects(adopt(caller.remote, checkpoint.head, approval));
    await adopt(caller.remote, revision, approval);
    const current = await requests.read(caller, owner.request);
    assert.deepEqual(current.runtime, replacement);
    assert.equal((await requests.retryCheckpoint(caller, current))?.kind, 'architecture');
  },
);

const rejection = {
  kind: 'blocked',
  reason: 'Independent review rejected the exact approved guide.',
} as const;
test(
  're-review requires an operator decision matching the exact rejected candidate',
  { skip: !url },
  async (t) => {
    const reviewTree = 'd'.repeat(40);
    const { setup, caller, owner, requests, approval } = await verifiedArchitect(t, {
      proposal: 'e'.repeat(64),
      checkpoint: { branch: '4-task', head: 'c'.repeat(40) },
      reviewTree,
    });
    const retry = async () =>
      requests.retryCheckpoint(caller, await requests.read(caller, owner.request));
    assert.equal(await retry(), undefined);
    const adopt = setup.adoptArchitectRuntime;
    for (const tree of [undefined, 'a'.repeat(40)])
      await assert.rejects(adopt(caller.remote, revision, { ...approval, reviewTree: tree }));
    await adopt(caller.remote, revision, approval);
    const current = await requests.read(caller, owner.request);
    assert.equal(current.state, 'queued');
    assert.deepEqual(current.runtime, replacement);
    assert.equal(await retry(), undefined);
  },
);
type PendingDelivery = {
  reviewTree?: string;
  proposal: string;
  checkpoint: { head: string; branch: string };
};

async function verifiedArchitect(t: TestContext, work?: PendingDelivery) {
  const { setup, caller, owner, requests } = await runtimeFixture(t);
  const landing = { commit: 'b'.repeat(40), tree: 'c'.repeat(40), target: 'staging' };
  await requests.submit(caller, owner.request, { command: 'architecture_update' }, revision);
  assert(await requests.claim(owner));
  const root = hostedProjectCoordination({
    project: caller.remote,
    worker: owner.worker,
    request: owner.request,
    connectionString: url!,
    exclusivePublication: true,
  }).admit(caller.remote, 'Architect');
  assert(root instanceof Journal);
  t.after(() => root.close());
  await requests.bind(owner, owner.request, root.taskID);
  const blocked = recordDelivery(root, caller.remote, landing, work);
  root.finish(blocked);
  await requests.settle(owner, owner.request, blocked);
  const stopped = await requests.read(caller, owner.request);
  const approval = {
    ...approveReplacement(stopped, caller.principal, root.taskID),
    ...(work ?? { landing }),
  };
  return { setup, caller, owner, requests, approval, landing };
}

test(
  'adopt a waiting task only at its confirmed work checkpoint without answering the gate',
  { skip: !url },
  async (t) => {
    const { caller, owner, requests, setup, held, approval, checkpoint } = await heldTask(t);
    const adopt = setup.adoptTaskRuntime;
    for (const change of [
      { gate: 'b'.repeat(64) },
      { version: '0' },
      { previous: replacement },
      { operator: 'other' },
      { checkpoint: { ...checkpoint, head: revision } },
      { checkpoint: { ...checkpoint, branch: 'other' } },
    ]) {
      await assert.rejects(adopt(caller.remote, revision, { ...approval, ...change }));
    }
    await assert.rejects(adopt(caller.remote, checkpoint.head, approval));
    assert.deepEqual(await requests.read(caller, owner.request), held);
    const recorded = await adopt(caller.remote, revision, approval);
    assert.deepEqual(await adopt(caller.remote, revision, approval), recorded);
    assert.deepEqual(await requests.read(caller, owner.request), {
      ...held,
      version: String(BigInt(held.version) + 1n),
      runtime: replacement,
    });
    await requests.answer(caller, owner.request, approval.gate, 'Resume checkpoint');
    await assert.rejects(requests.claim(owner), /pinned Host image/);
    assert.equal(
      (await requests.claim({ ...owner, runtime: replacement }))?.execution,
      approval.execution,
    );
  },
);

const { supplier } = holds;
test('only the exact blocked supplier can resume with a new runtime', { skip: !url }, async (t) => {
  const { caller, owner, requests, setup, held, approval, checkpoint } = await heldTask(t, true);
  const { gate, ...common } = approval;
  const decision = { ...common, blockedSupplier: supplier };
  const adopt = (input: unknown) => setup.adoptTaskRuntime(caller.remote, revision, input);
  for (const change of [
    { version: '0' },
    { operator: 'other' },
    { previous: replacement },
    { checkpoint: { ...checkpoint, head: revision } },
    { gate },
    ...Object.keys(supplier).map((key) => ({ blockedSupplier: { ...supplier, [key]: 'other' } })),
  ])
    await assert.rejects(adopt({ ...decision, ...change }));
  assert.deepEqual(await requests.read(caller, owner.request), held);
  const saved = await adopt(decision);
  assert.deepEqual(await adopt(decision), saved);
  const next = await requests.read(caller, owner.request);
  assert.equal(next.state, 'queued');
  assert.equal(next.execution, held.execution);
  assert.deepEqual(next.runtime, replacement);
  await assert.rejects(requests.claim(owner), /pinned Host image/);
  assert.equal(
    (await requests.claim({ ...owner, runtime: replacement }))?.execution,
    held.execution,
  );
});

test('a model hold cannot be replaced by supplier runtime adoption', { skip: !url }, async (t) => {
  const { caller, setup, approval, held, requests } = await heldTask(t, 'model');
  const { gate, ...common } = approval;
  await assert.rejects(
    setup.adoptTaskRuntime(caller.remote, revision, { ...common, blockedSupplier: supplier }),
  );
  assert.deepEqual(await requests.read(caller, held.id), held);
});

async function heldTask(t: TestContext, blocked: holds.Hold = false, edit?: holds.EditCase) {
  const { caller, owner, requests, setup } = await runtimeFixture(t, !!edit);
  const goal = 'Repair the blocked command observer';
  const gate = { id: 'a'.repeat(64), question: goal };
  const checkpoint = { head: 'c'.repeat(40), branch: '2-task' };
  await requests.submit(caller, owner.request, { command: 'task_run', goal }, revision);
  assert(await requests.claim(owner));
  const journal = runtimeJournal(owner, goal);
  journal.record({ checkpoint: { head: checkpoint.head } });
  journal.record({ gitWorkCheckpoint: { ...checkpoint, remote: caller.remote } });
  journal.record({ confirmed: checkpoint.head });
  if (edit) holds.localEdit(journal, checkpoint.head, edit);
  const outcome = holds.recordHold(journal, blocked, checkpoint.head, revision);
  journal.finish(outcome);
  journal.close();
  await requests.bind(owner, owner.request, journal.taskID);
  if (blocked === 'cancelled' || blocked === 'expired')
    await requests.cancel(caller, owner.request, 'Operator stop');
  await requests.settle(owner, owner.request, outcome, blocked ? undefined : gate);
  const held = await requests.read(caller, owner.request);
  const approval = {
    ...approveReplacement(held, caller.principal, journal.taskID),
    gate: gate.id,
    checkpoint,
  };
  return { caller, owner, requests, setup, held, approval, checkpoint, run: journal.run };
}

const failedDelivery = { kind: 'failed' } as const;
const pendingLanding = { kind: 'blocked', resume: 'staging' } as const;
function recordDelivery(
  root: Journal,
  remote: string,
  landing: { commit: string; tree: string; target: string },
  work?: PendingDelivery,
) {
  if (work) {
    root.record({
      architectureDecision: { action: 'approve', id: work.proposal, baseline: revision },
    });
    root.record({ architectureDelivery: work.proposal });
  }
  const child = root.child('Delivery', 'architecture:delivery');
  if (!(child instanceof Journal)) throw Error('Missing delivery');
  if (work) {
    child.record({ checkpoint: { head: work.checkpoint.head } });
    child.record({ gitWorkCheckpoint: { remote, ...work.checkpoint } });
    child.record({ confirmed: work.checkpoint.head });
    child.record({
      architectureAdoption: { id: work.proposal, before: revision, revision: work.checkpoint.head },
    });
  } else {
    child.record({ gitLandingConfirmed: landing.commit });
    child.record({ protectedStagingVerified: { ...landing, parent: revision } });
  }
  if (work?.reviewTree) recordRejection(child, work.reviewTree);
  const blocked = work?.reviewTree ? rejection : work ? failedDelivery : pendingLanding;
  child.finish(blocked);
  return blocked;
}

function recordRejection(child: Journal, tree: string) {
  child.record({
    candidate: { digest: tree },
    verdict: { kind: 'rejected', candidate: tree },
  });
}

for (const mode of ['expired', 'failed'] as const)
  test(
    'Confirmed work retains its failure until explicit Retry after adoption (' + mode + ')',
    { skip: !url },
    async (t) => {
      const { caller, owner, requests, setup, held, approval, checkpoint, run } = await heldTask(
        t,
        mode,
      );
      const { gate, ...input } = approval;
      const common = { ...input, failedTask: true };
      const expiration = { ...holds.expiry, run, reason: 'Operator stop' };
      const decision = mode === 'expired' ? { ...common, expiration } : common;
      const adopt = (request: unknown) => setup.adoptTaskRuntime(caller.remote, revision, request);
      if (mode === 'expired') await rejectUnboundExpiry(adopt, common, expiration);
      for (const change of [
        { gate },
        { previous: replacement },
        { checkpoint: { ...checkpoint, head: revision } },
        { version: '0' },
      ])
        await assert.rejects(adopt({ ...decision, ...change }));
      assert.deepEqual(await requests.read(caller, owner.request), held);
      const applied = await adopt(decision);
      assert.deepEqual(await adopt(decision), applied);
      const next = await requests.read(caller, owner.request);
      assert.deepEqual(next, {
        ...held,
        version: String(BigInt(held.version) + 1n),
        runtime: replacement,
      });
      assert.equal((await requests.retryCheckpoint(caller, next))?.kind, 'activity');
    },
  );

for (const mode of ['revision', 'verification', 'activated'] as const)
  test(`runtime recovery checks exact hold and activation (${mode})`, { skip: !url }, async (t) => {
    const { caller, owner, requests, setup, held, approval } = await heldTask(t, mode);
    const { gate, ...common } = approval;
    const key = mode === 'revision' ? 'blockedRevision' : 'blockedVerification';
    const hold = mode === 'revision' ? holds.repair : holds.verification;
    const adopt = (value: unknown) =>
      setup.adoptTaskRuntime(caller.remote, revision, { ...common, [key]: value });
    for (const [field, value] of Object.entries(hold))
      await assert.rejects(adopt({ ...hold, [field]: 'a'.repeat(value.length) }));
    if (mode === 'activated') await assert.rejects(adopt(hold));
    assert.deepEqual(await requests.read(caller, owner.request), held);
    if (mode === 'activated') return;
    const saved = await adopt(hold);
    assert.deepEqual(await adopt(hold), saved);
    const next = await requests.read(caller, owner.request);
    assert.equal(next.state, 'queued');
    assert.equal(next.execution, held.execution);
    assert.deepEqual(next.runtime, replacement);
  });

test(
  'only explicit adoption of the exact cancelled attempt can resume it',
  { skip: !url },
  async (t) => {
    const { caller, owner, requests, setup, held, approval, run } = await heldTask(t, 'cancelled');
    const { gate, ...common } = approval;
    const adopt = (attempt: number, reason: string) =>
      setup.adoptTaskRuntime(caller.remote, revision, {
        ...common,
        cancelledTask: { run: attempt, reason },
      });
    await assert.rejects(adopt(run + 1, 'Operator stop'));
    await assert.rejects(adopt(run, 'Other'));
    assert.deepEqual(await requests.read(caller, owner.request), held);
    const saved = await adopt(run, 'Operator stop');
    assert.deepEqual(await adopt(run, 'Operator stop'), saved);
    const next = await requests.read(caller, owner.request);
    assert.equal(next.execution, held.execution);
    assert.equal(next.state, 'queued');
    assert.equal((await requests.claim({ ...owner, runtime: replacement }))?.id, held.id);
  },
);

async function rejectUnboundExpiry(
  adopt: (value: unknown) => Promise<unknown>,
  common: object,
  expiration: typeof holds.expiry & { run: number; reason: string },
) {
  await assert.rejects(adopt(common));
  for (const mismatch of [
    { run: expiration.run + 1 },
    { reason: 'Other' },
    { node: 'other' },
    { deadline: expiration.deadline + 1 },
  ]) {
    await assert.rejects(adopt({ ...common, expiration: { ...expiration, ...mismatch } }));
  }
}

for (const mode of ['unchanged', 'foreign', 'missing', 'changed'] as const)
  test('Local edit proof ' + mode, { skip: !url }, async (t) => {
    const { caller, setup, approval } = await heldTask(t, 'failed', mode);
    const { gate, ...input } = approval;
    const proof = { ...input, failedTask: true, interruptedContribution: holds.change };
    const result = setup.adoptTaskRuntime(caller.remote, revision, proof);
    if (mode === 'unchanged') await result;
    else await assert.rejects(result, /inactive, confirmed/);
  });
