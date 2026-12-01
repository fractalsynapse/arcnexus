import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import type { GitPublicationDraft } from '../../../../packages/collaboration/src/index.js';
import { gitDeliveryPlugin } from '../../../../packages/delivery/src/index.js';
import { configureRuntimeRoles } from '../../src/runtime-roles.js';
import {
  Journal,
  WorkflowRequests,
  claimStagingDispatch,
  hostedProjectCoordination,
} from '../../../../packages/coordination/src/index.js';
import { connect, fixture, url } from '../fixtures/hosted-coordination.js';

export const suite = { owner: 'db-app', level: 'integration', tags: ['postgresql'] } as const;

test(
  'trusted staging dispatch requires the exact fenced receipt, accepted tree and one claimed effect',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(t, 'Initialize test project');
    await configurePublisherRole(database);
    const [first, peer] = await Promise.all([publisherConnection(t), publisherConnection(t)]);
    const { journal, receipt, worker } = await admitted(database, project);
    t.after(() => journal.close());
    await exerciseClaim(first, peer, journal, { remote: project, receipt, worker });
    await assert.rejects(
      first.query('UPDATE arcnexus_coordination.pending_staging SET project=project WHERE false'),
      /permission denied/,
    );
  },
);

test(
  'a project-exclusive Architect receipt can reconcile its child publication through the same fence',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(t, 'Initialize Architect publication');
    const authority = await exclusiveReceipt(database, project);
    const { requests, owner, caller, coordination } = authority;
    const root = coordination.admit(project, 'Architect');
    assert(root instanceof Journal);
    t.after(() => root.close());
    const child = root.child('Deliver architecture', 'architecture:delivery');
    assert(child instanceof Journal);
    await claimChildAndHold(database, child, owner);
    child.finish({ kind: 'blocked', resume: 'staging' });
    root.finish({ kind: 'blocked', resume: 'staging' });
    await requests.settle(owner, owner.request, { kind: 'blocked', resume: 'staging' });
    await assert.rejects(
      requests.submit(
        caller,
        randomUUID(),
        { command: 'task_run', goal: 'Concurrent' },
        owner.revision,
      ),
      /busy/,
    );
    assert.equal((await requests.retryIntegration(caller, owner.request)).state, 'queued');
    await resumeChild(authority, child.taskID);
  },
);

test(
  'a resumed publishing child reconciles the retained Git commit in PostgreSQL without another write',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(t, 'Initialize a Git publication');
    const authority = await exclusiveReceipt(database, project);
    const { coordination, owner, requests, caller } = authority;
    const git = await GitEffectFixture.create(project);
    const root = coordination.admit(project, 'Architect');
    assert(root instanceof Journal);
    const child = root.child('Deliver architecture', 'architecture:delivery');
    assert(child instanceof Journal);
    try {
      await assert.rejects(git.land(child), /exact Git landing/);
      child.finish({ kind: 'blocked', resume: 'staging' });
      root.finish({ kind: 'blocked', resume: 'staging' });
      await requests.settle(owner, owner.request, { kind: 'blocked', resume: 'staging' });
    } finally {
      root.close();
    }
    assert.equal((await requests.retryIntegration(caller, owner.request)).state, 'queued');
    git.visible = true;
    await resumeChild(authority, child.taskID, (resumed) => git.reconcile(resumed));
    assert.equal(git.dispatches, 1);
  },
);

test(
  'the same maintainer PR and head retains one receipt after the original settles',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(
      t,
      'Initialize contributor receipt project',
    );
    const requests = new WorkflowRequests(database);
    const caller = { remote: project, principal: 'contributor-maintainer' };
    const owner = {
      remote: project,
      worker: 'contributor-worker',
      request: randomUUID(),
      revision: 'staging',
    };
    const request = {
      command: 'task_run',
      goal: 'Review contributor pull request #17',
      contributor: { pr: '17', head: 'a'.repeat(40) },
    };
    await requests.submit(caller, owner.request, request, owner.revision);
    const claim = await requests.claim(owner);
    assert.equal(claim?.principal, caller.principal);
    await requests.settle(owner, owner.request, { kind: 'blocked' });
    await assert.rejects(requests.submit(caller, randomUUID(), request, owner.revision), /busy/);
    assert.equal((await requests.replay(caller, undefined, request))?.id, owner.request);
    const next = { ...request, contributor: { ...request.contributor, head: 'b'.repeat(40) } };
    assert.notEqual(
      (await requests.submit(caller, randomUUID(), next, owner.revision)).id,
      owner.request,
    );
  },
);

async function configurePublisherRole(database: Awaited<ReturnType<typeof connect>>) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-publisher-role-'));
  const password = join(directory, 'api');
  const previous = process.env.ARC_API_DB_PASSWORD_FILE;
  writeFileSync(password, randomUUID(), { mode: 0o600 });
  process.env.ARC_API_DB_PASSWORD_FILE = password;
  try {
    await configureRuntimeRoles(database);
  } finally {
    if (previous) process.env.ARC_API_DB_PASSWORD_FILE = previous;
    else delete process.env.ARC_API_DB_PASSWORD_FILE;
    rmSync(directory, { recursive: true, force: true });
  }
}

async function publisherConnection(t: TestContext) {
  const database = await connect();
  t.after(() => database.end());
  await database.query('SET ROLE arc_api');
  return database;
}

async function hostedRepository(t: Parameters<typeof fixture>[0], purpose: string) {
  const { directory, database, project, setup, sqlite } = await fixture(t);
  const native = sqlite.admit(project, purpose);
  assert(native instanceof Journal);
  native.finish({ kind: 'satisfied' });
  native.close();
  await setup.cutover(directory, project);
  return { database, project };
}

async function exclusiveReceipt(database: Awaited<ReturnType<typeof connect>>, project: string) {
  const owner = {
    remote: project,
    request: randomUUID(),
    worker: 'exclusive-fixture',
    revision: 'admitted',
  };
  const caller = { remote: project, principal: 'operator' };
  const requests = new WorkflowRequests(database);
  await requests.submit(caller, owner.request, { command: 'architecture_update' }, owner.revision);
  assert.equal(await requests.protectsExclusivePublication(owner), true);
  assert.equal((await requests.claim(owner))?.id, owner.request);
  const coordination = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: owner.request,
    connectionString: url!,
    exclusivePublication: true,
  });
  assert.equal(coordination.independentHosted, false);
  return { requests, owner, caller, coordination };
}

async function claimChildAndHold(
  database: Awaited<ReturnType<typeof connect>>,
  child: Journal,
  owner: { remote: string; request: string; worker: string },
) {
  const input = { ...owner, receipt: owner.request, run: child.run, ...publication() };
  recordPublication(child, input);
  recordNativeVerdict(child, input);
  recordExternalReview(child, input, 'APPROVED');
  await child.withStagingIntegration(async (lease) => {
    await lease.begin();
    assert.equal(await claimStagingDispatch(database, input), true);
    assert.equal(await claimStagingDispatch(database, input), false);
  });
}

/** A new writer for the same receipt can reconcile just the retained logical publication. */
async function resumeChild(
  authority: Awaited<ReturnType<typeof exclusiveReceipt>>,
  prior: string,
  reconcile = releaseRetainedEffect,
) {
  const { requests, owner, coordination } = authority;
  assert.equal(await requests.protectsExclusivePublication(owner), true);
  assert.equal((await requests.claim(owner))?.id, owner.request);
  const root = coordination.admit(owner.remote, 'Architect');
  assert(root instanceof Journal);
  try {
    await assert.rejects(
      root.withStagingIntegration(async () =>
        assert.fail('Root impersonated its publishing child'),
      ),
      /needs reconciliation/,
    );
    const child = root.child('Deliver architecture', 'architecture:delivery');
    assert(child instanceof Journal);
    assert.equal(child.taskID, prior);
    await reconcile(child);
    child.finish({ kind: 'merged' });
    root.finish({ kind: 'merged' });
    await requests.settle(owner, owner.request, { kind: 'merged' });
  } finally {
    root.close();
  }
}

async function releaseRetainedEffect(child: Journal) {
  await child.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, true);
    await lease.resolved();
  });
}

/** Simulate unavailable Git acknowledgment while the real journal owns and restores the fence. */
class GitEffectFixture {
  readonly context = new Context();
  readonly landing = 'f'.repeat(40);
  dispatches = 0;
  visible = false;

  /** Bind the test Git effect to the existing hosted project. */
  private constructor(private readonly draft: GitPublicationDraft) {}

  /** Mount Delivery with a controlled Git result and real journal wiring. */
  static async create(project: string) {
    const { target, parent, head, candidate } = publication();
    const fixture = new GitEffectFixture({
      remote: project,
      target,
      expectedTarget: parent,
      reviewedSource: head,
      tree: candidate,
    });
    fixture.context.provide('gitRepository', {
      prepare: async () => fixture.landing,
      observesLanding: async () => fixture.visible,
      remoteHead: async () => parent,
      publish: async () => {
        fixture.dispatches++;
        return { kind: 'uncertain', reason: 'The transport acknowledgment was lost' };
      },
    });
    await fixture.context.use(gitDeliveryPlugin);
    return fixture;
  }

  /** Dispatch under the live child's staging lease. */
  land(child: Journal) {
    return this.context.gitDelivery.land(
      child,
      '/fixture',
      this.draft,
      new AbortController().signal,
    );
  }

  /** Confirm the previous dispatch and observe the resolved fence from a new connection. */
  async reconcile(child: Journal) {
    assert.equal(await this.land(child), this.landing);
    assert.deepEqual(child.events().at(-1), { gitLandingConfirmed: this.landing });
    await child.withStagingIntegration(async (lease) => assert.equal(lease.pending, false));
  }
}

/** Prove cross-connection query replay cannot claim the same external dispatch twice. */
async function exerciseClaim(
  database: Awaited<ReturnType<typeof connect>>,
  peer: Awaited<ReturnType<typeof connect>>,
  journal: Journal,
  identity: { remote: string; receipt: string; worker: string },
) {
  const input = { ...identity, run: journal.run, ...publication() };
  assert.equal(await claimStagingDispatch(database, input), false);
  recordPublication(journal, input);
  await journal.withStagingIntegration(async (lease) => {
    await lease.begin();
    assert.equal(await claimStagingDispatch(database, { ...input, worker: 'other-worker' }), false);
    assert.equal(
      await claimStagingDispatch(database, { ...input, candidate: 'wrong tree' }),
      false,
    );
    await verifyReviewDecision(database, peer, journal, input);
  });
  await journal.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, true);
    assert.equal(await claimStagingDispatch(database, input), false);
    await lease.resolved();
  });
}

/** Refuse missing or mismatched native evidence and preserve the newest external review decision. */
async function verifyReviewDecision(
  database: Awaited<ReturnType<typeof connect>>,
  peer: Awaited<ReturnType<typeof connect>>,
  journal: Journal,
  input: Parameters<typeof claimStagingDispatch>[1],
) {
  const claim = () => claimStagingDispatch(database, input);
  recordExternalReview(journal, input, null);
  assert.equal(await claim(), false);
  recordNativeVerdict(journal, input, 'wrong acceptance');
  assert.equal(await claim(), false);
  recordNativeVerdict(journal, input);
  for (const state of ['REVIEW_REQUIRED', 'CHANGES_REQUESTED'] as const) {
    recordExternalReview(journal, input, state);
    assert.equal(await claim(), false);
  }
  recordExternalReview(journal, input, null);
  const outcomes = await Promise.all([claim(), claimStagingDispatch(peer, input)]);
  assert.deepEqual(outcomes.sort(), [false, true]);
}

/** Reuse the same observation shapes the Delivery fence emits. */
function recordPublication(journal: Journal, input: ReturnType<typeof publication>) {
  journal.record({
    publication: {
      ...publication(),
      verification: verificationIdentity(input),
    },
  });
  journal.record({
    publicationAction: 'merge',
    pr: input.pr,
    head: input.head,
    parent: input.parent,
  });
}

function recordNativeVerdict(
  journal: Journal,
  input: ReturnType<typeof publication>,
  acceptance?: string,
) {
  journal.record({
    candidate: { digest: input.candidate },
    verdict: {
      candidate: input.candidate,
      kind: 'accepted',
      verification: verificationIdentity(input, acceptance),
    },
  });
}

function recordExternalReview(
  journal: Journal,
  input: ReturnType<typeof publication>,
  reviewDecision: 'APPROVED' | 'REVIEW_REQUIRED' | 'CHANGES_REQUESTED' | null,
) {
  journal.record({
    publicationVerification: { pr: input.pr, head: input.head, reviewDecision },
  });
}

function verificationIdentity(input: ReturnType<typeof publication>, acceptance = 'criteria') {
  return {
    tree: input.candidate,
    base: input.parent,
    capture: 'model',
    acceptance,
    inputs: 'checks',
  };
}

/** Claim an exact matching active worker and root journal through native Coordination. */
async function admitted(database: Awaited<ReturnType<typeof connect>>, project: string) {
  const receipt = randomUUID();
  const worker = 'isolated-fixture';
  const goal = 'Verify trusted stage publication';
  const requests = new WorkflowRequests(database);
  await requests.submit(
    { remote: project, principal: 'operator' },
    receipt,
    { command: 'task_run', goal },
    'admitted',
  );
  const claimed = await requests.claim({
    remote: project,
    request: receipt,
    worker,
    revision: 'admitted',
  });
  assert.equal(claimed?.id, receipt);
  const manager = hostedProjectCoordination({
    project,
    worker,
    request: receipt,
    connectionString: url!,
  });
  const journal = manager.admit(project, goal, true, 'hosted:' + receipt);
  assert(journal instanceof Journal);
  return { journal, receipt, worker };
}

function publication() {
  return {
    branch: '9-task',
    pr: 'https://github.com/example/project/pull/9',
    target: 'staging',
    head: 'a'.repeat(40),
    parent: 'b'.repeat(40),
    candidate: 'c'.repeat(40),
  };
}
