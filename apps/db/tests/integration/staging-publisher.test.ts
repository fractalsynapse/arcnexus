import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import {
  type GitPublicationDraft,
  type RepositoryMergeDispatch,
  isNativeGitHubMerge,
} from '../../../../packages/collaboration/src/index.js';
import { gitDeliveryPlugin } from '../../../../packages/delivery/src/index.js';
import { BareDispatch } from '../fixtures/bare-dispatch.js';
import { configureRuntimeRoles } from '../../src/runtime-roles.js';
import {
  Journal,
  WorkflowRequests,
  claimGitStagingDispatch,
  hostedProjectCoordination,
} from '../../../../packages/coordination/src/index.js';
import { beforeDatabaseDrop, connect, fixture, url } from '../fixtures/hosted-coordination.js';
import {
  gitDispatch,
  publication,
  recordExternalReview,
  recordNativeVerdict,
  recordPublication,
  verifyGatewayAcknowledgment,
  verifyObservationScope,
} from '../fixtures/staging-publisher-evidence.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

test(
  'bare Git verifies the source and publishes through the authenticated PostgreSQL dispatch',
  { skip: !url },
  async (t) => {
    const { directory, database, setup, sqlite } = await fixture(t);
    await configurePublisherRole(database);
    const api = await publisherConnection(t, database.fixtureUrl);
    const bare = await BareDispatch.create(t, directory, api);
    const journal = sqlite.admit(bare.remote, 'Bootstrap the bare project');
    assert(journal instanceof Journal);
    journal.finish({ kind: 'satisfied' });
    journal.close();
    await setup.cutover(directory, bare.remote);
    const admittedReceipt = await admitted(database, bare.remote);
    beforeDatabaseDrop(t, () => admittedReceipt.journal.close());
    await bare.verify(admittedReceipt);
  },
);

for (const strategy of ['guarded-git', 'github-pr'] as const) {
  test(
    'trusted staging dispatch fences exact ' + strategy + ' intent and accepted evidence',
    { skip: !url },
    async (t) => {
      const { database, project } = await hostedRepository(t, 'Initialize test project');
      await configurePublisherRole(database);
      const [first, peer] = await Promise.all([
        publisherConnection(t, database.fixtureUrl),
        publisherConnection(t, database.fixtureUrl),
      ]);
      const { journal, receipt, worker } = await admitted(database, project);
      beforeDatabaseDrop(t, () => journal.close());
      const input = stagedDispatch(project, receipt, worker, journal.run, strategy);
      await exerciseClaim(first, peer, journal, input);
      await assert.rejects(
        first.query('UPDATE arcnexus_coordination.pending_staging SET project=project WHERE false'),
        /permission denied/,
      );
    },
  );
}

test(
  'a project-exclusive Architect receipt can reconcile its child publication through the same fence',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(t, 'Initialize Architect publication');
    const authority = await exclusiveReceipt(database, project);
    const { requests, owner, caller, coordination } = authority;
    const root = coordination.admit(project, 'Architect');
    assert(root instanceof Journal);
    beforeDatabaseDrop(t, () => root.close());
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
  'a request lost before the protected publisher claim can retry the same exact effect',
  { skip: !url },
  async (t) => {
    const { database, project } = await hostedRepository(t, 'Initialize a Git publication');
    const authority = await exclusiveReceipt(database, project);
    const { coordination } = authority;
    const git = await GitEffectFixture.create(project);
    const root = coordination.admit(project, 'Architect');
    assert(root instanceof Journal);
    beforeDatabaseDrop(t, () => root.close());
    const child = root.child('Deliver architecture', 'architecture:delivery');
    assert(child instanceof Journal);
    await assert.rejects(git.land(child), /exact Git landing/);
    assert.equal(git.dispatches, 1);
    git.onPublish = () => (git.visible = true);
    assert.equal(await git.land(child), git.landing);
    assert.equal(git.dispatches, 2);
    await child.withStagingIntegration(async (lease) => assert.equal(lease.pending, false));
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

async function publisherConnection(t: TestContext, fixtureUrl: string) {
  const database = await connect(fixtureUrl);
  beforeDatabaseDrop(t, () => database.end());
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
    connectionString: database.fixtureUrl,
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
  const input = gitDispatch(owner.remote, owner.request, owner.worker, child.run);
  recordPublication(child, input);
  recordNativeVerdict(child, publication());
  recordExternalReview(child, publication(), 'APPROVED');
  await child.withStagingIntegration(async (lease) => {
    await lease.begin();
    assert.equal(await claimGitStagingDispatch(database, input, true), true);
    assert.equal(await claimGitStagingDispatch(database, input, true), false);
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
  onPublish?: () => void;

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
        fixture.onPublish?.();
        if (fixture.visible) return { kind: 'published', commit: fixture.landing };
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
      { issue: '9', policy: 'required', review: 'review:9' },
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
  input: RepositoryMergeDispatch,
) {
  assert.equal(await claimGitStagingDispatch(database, input, true), false);
  recordPublication(journal, input);
  await verifyObservationScope(database, input);
  await journal.withStagingIntegration(async (lease) => {
    await lease.begin();
    assert.equal(await claimGitStagingDispatch(database, wrongIntent(input), true), false);
    await verifyReviewDecision(database, peer, journal, input);
    await verifyGatewayAcknowledgment(database, input);
  });
  await journal.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, true);
    assert.equal(await lease.releaseUnclaimed?.(), false);
    assert.equal(await claimGitStagingDispatch(database, input, true), false);
    await lease.resolved();
  });
}

function wrongIntent(input: RepositoryMergeDispatch): RepositoryMergeDispatch {
  const { publication } = input;
  const changed = isNativeGitHubMerge(publication)
    ? { ...publication, policy: 'e'.repeat(64) }
    : { ...publication, landing: 'e'.repeat(40) };
  return { ...input, publication: changed };
}

function stagedDispatch(
  remote: string,
  receipt: string,
  worker: string,
  run: number,
  strategy: string,
): RepositoryMergeDispatch {
  const input = gitDispatch(remote, receipt, worker, run);
  if (strategy === 'guarded-git') return input;
  const { target, expectedTarget, reviewedSource, tree } = input.publication;
  const { branch: sourceBranch, pr: review } = publication();
  return {
    ...input,
    publication: {
      remote,
      target,
      expectedTarget,
      reviewedSource,
      tree,
      review,
      sourceBranch,
      message: 'Reviewed native landing',
      adapter: 'github-pr',
      policy: 'd'.repeat(64),
    },
  };
}

/** Refuse missing or mismatched native evidence and preserve the newest external review decision. */
async function verifyReviewDecision(
  database: Awaited<ReturnType<typeof connect>>,
  peer: Awaited<ReturnType<typeof connect>>,
  journal: Journal,
  input: RepositoryMergeDispatch,
) {
  const claim = () => claimGitStagingDispatch(database, input, true);
  recordExternalReview(journal, publication(), null);
  assert.equal(await claim(), false);
  recordNativeVerdict(journal, publication(), 'wrong acceptance');
  assert.equal(await claim(), false);
  recordNativeVerdict(journal, publication());
  for (const state of ['REVIEW_REQUIRED', 'CHANGES_REQUESTED'] as const) {
    recordExternalReview(journal, publication(), state);
    assert.equal(await claim(), false);
  }
  recordExternalReview(journal, publication(), null);
  const outcomes = await Promise.all([claim(), claimGitStagingDispatch(peer, input, true)]);
  assert.deepEqual(outcomes.sort(), [false, true]);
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
    connectionString: database.fixtureUrl,
  });
  const journal = manager.admit(project, goal, true, 'hosted:' + receipt);
  assert(journal instanceof Journal);
  return { journal, receipt, worker };
}
