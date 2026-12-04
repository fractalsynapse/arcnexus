import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  hostedProjectCoordination,
  Journal,
  WorkflowRequests,
} from '../../../../packages/coordination/src/index.js';
import { fixture, url, connect } from '../fixtures/hosted-coordination.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'hosted-delivery'],
} as const;

const initial = {
  target: 'staging',
  issue: '17',
  review: 'review:17',
  commit: 'a'.repeat(40),
  parent: 'b'.repeat(40),
  tree: 'c'.repeat(40),
  policy: 'captured',
};
const correction = {
  ...initial,
  parent: 'f'.repeat(40),
  commit: 'd'.repeat(40),
  tree: 'e'.repeat(40),
};
const failure = 'retained failed check';
const basis = { failure, landing: initial.commit, base: correction.parent };

test(
  'DE-24: only the originating reviewed correction can advance a failed staging landing',
  { skip: !url },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    const seed = sqlite.admit(project, 'Initialize protected staging');
    assert(seed instanceof Journal);
    seed.finish({ kind: 'satisfied' });
    seed.close();
    await setup.cutover(directory, project);
    let first = await scoped(database, project, 'First task');
    const sibling = await scoped(database, project, 'Sibling can still work');
    t.after(() => {
      first.journal.close();
      sibling.journal.close();
    });
    await first.journal.withStagingIntegration(async (lease) => {
      await lease.begin();
      first.journal.record({ gitLandingConfirmed: initial.commit });
      await lease.confirmed(initial);
    });
    first = await retryUnchecked(first);
    await blockSibling(sibling.journal);
    await first.journal.withStagingIntegration(async (lease) => {
      assert.equal(lease.pending, false);
      first.journal.record({ stagingCheckFailure: { landing: initial, identity: failure } });
      await lease.failed(initial, failure);
      await assert.rejects(lease.authorize(correction), /linked correction/);
    });
    await blockSibling(sibling.journal);
    await correct(first.journal);
    await sibling.journal.withStagingIntegration((lease) => lease.authorize(correction));
  },
);

async function blockSibling(journal: Journal) {
  await journal.withStagingIntegration(async (lease) => {
    await assert.rejects(lease.authorize({ ...correction, correction: basis }), /staging checks/);
  });
}

async function correct(journal: Journal) {
  await journal.withStagingIntegration(async (lease) => {
    await assert.rejects(
      lease.authorize({ ...correction, parent: initial.parent, correction: basis }),
      /linked correction/,
    );
    const next = { ...correction, correction: basis };
    await lease.authorize(next);
    await lease.begin();
    journal.record({ gitLandingConfirmed: next.commit });
    await lease.confirmed(next);
    assert.equal((await lease.barrier(next.target))?.commit, correction.commit);
    await assert.rejects(lease.verified(initial), /held staging landing/);
    await assert.rejects(lease.verified(next), /held staging landing/);
    journal.record({ protectedStagingVerified: next });
    await lease.verified(next);
  });
}

async function scoped(
  database: Awaited<ReturnType<typeof connect>>,
  project: string,
  goal: string,
) {
  const receipt = randomUUID();
  const owner = { worker: receipt, request: receipt, revision: 'admitted', remote: project };
  const requests = new WorkflowRequests(database);
  await requests.submit(
    { remote: project, principal: 'operator' },
    receipt,
    { command: 'task_run', goal },
    owner.revision,
  );
  assert.equal((await requests.claim(owner))?.id, receipt);
  const coordination = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: receipt,
    connectionString: url!,
  });
  return { journal: admit(), admit, owner, requests };

  function admit() {
    const journal = coordination.admit(project, goal, true, 'hosted:' + receipt);
    assert(journal instanceof Journal);
    return journal;
  }
}

/** Reopen a cancelled receipt even before it records a task-level retry state. */
async function retryUnchecked(value: Awaited<ReturnType<typeof scoped>>) {
  const { journal, owner, requests, admit } = value;
  const outcome = { kind: 'cancelled', evidence: [] };
  journal.finish(outcome);
  journal.close();
  await requests.settle(owner, owner.request, outcome);
  const retained = await requests.retryIntegration(
    { remote: owner.remote, principal: 'operator' },
    owner.request,
  );
  assert.equal(retained.id, owner.request);
  assert.equal((await requests.claim(owner))?.id, owner.request);
  return { ...value, journal: admit() };
}
