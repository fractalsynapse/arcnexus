import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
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
    const { directory, database, project, setup, sqlite } = await fixture(t);
    const native = sqlite.admit(project, 'Initialize test project');
    assert(native instanceof Journal);
    native.finish({ kind: 'satisfied' });
    native.close();
    await setup.cutover(directory, project);
    const peer = await connect();
    t.after(() => peer.end());
    const { journal, receipt, worker } = await admitted(database, project);
    t.after(() => journal.close());
    await exerciseClaim(database, peer, journal, { remote: project, receipt, worker });
  },
);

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
    const outcomes = await Promise.all([
      claimStagingDispatch(database, input),
      claimStagingDispatch(peer, input),
    ]);
    assert.deepEqual(outcomes.sort(), [false, true]);
  });
  await journal.withStagingIntegration(async (lease) => {
    assert.equal(lease.pending, true);
    assert.equal(await claimStagingDispatch(database, input), false);
    await lease.resolved();
  });
}

/** Reuse the same observation shapes the Delivery fence emits. */
function recordPublication(journal: Journal, input: ReturnType<typeof publication>) {
  journal.record({
    publication: {
      ...publication(),
      verification: { tree: input.candidate, base: input.parent },
    },
  });
  journal.record({
    publicationVerification: { pr: input.pr, head: input.head, reviewDecision: 'APPROVED' },
  });
  journal.record({
    publicationAction: 'merge',
    pr: input.pr,
    head: input.head,
    parent: input.parent,
  });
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
