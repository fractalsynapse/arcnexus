import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
  readImportedTimeline,
  requiredCheckMigration,
  type RequiredCheckAssignment,
} from '../../../../packages/coordination/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { verifyPlatformDatabase } from '../../src/index.js';
import { fixture, url } from '../fixtures/hosted-coordination.js';

export const suite = { owner: 'db-app', level: 'integration', tags: ['postgresql'] } as const;

test(
  'canonical setup supports runtime assignment and preserves exact history on repeat',
  { skip: !url },
  async (t) => {
    const state = await fixture(t);
    const seed = await retainedApproval(state);
    const history = await readImportedTimeline(state.database, state.project, seed.taskID);
    const requests = new WorkflowRequests(state.database);
    const caller = { remote: state.project, principal: 'db-regression' };
    const [first, second] = await retainedRequests(requests, caller);
    const owner = { remote: state.project, worker: randomUUID(), request: first.id };
    await requests.claim({ ...owner, revision: first.revision });
    const journal = admitted(state.project, owner);
    t.after(() => journal.close());
    await requests.bind(owner, first.id, journal.taskID);
    await assertRuntimeAssignment(requests, owner, journal);
    await assertRepeat(state, requests, caller, [first.id, second.id]);
    assert.deepEqual(
      await readImportedTimeline(state.database, state.project, seed.taskID),
      history,
    );
  },
);

async function retainedRequests(
  requests: WorkflowRequests,
  caller: { remote: string; principal: string },
) {
  const first = await requests.submit(
    caller,
    randomUUID(),
    { command: 'task_run', goal: 'First retained request' },
    'original-revision',
  );
  const second = await requests.submit(
    caller,
    randomUUID(),
    { command: 'task_run', goal: 'Distinct pending request' },
    'second-revision',
  );
  return [first, second] as const;
}

async function retainedApproval(state: Awaited<ReturnType<typeof fixture>>) {
  const seed = state.sqlite.admit(state.project, 'Retained approval');
  assert(seed instanceof Journal);
  seed.record({
    clarification: {
      question: 'Keep original schema?',
      answer: 'Yes, preserve it.\nKeep receipts too.',
    },
  });
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await state.setup.cutover(state.directory, state.project);
  return seed;
}

function admitted(project: string, owner: { worker: string; request: string }) {
  const journal = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: owner.request,
    connectionString: url!,
  }).admit(project, 'First retained request');
  assert(journal instanceof Journal);
  return journal;
}

async function assertRuntimeAssignment(
  requests: WorkflowRequests,
  owner: { remote: string; worker: string; request: string },
  journal: Journal,
) {
  const input: RequiredCheckAssignment = {
    id: randomUUID(),
    receipt: owner.request,
    execution: journal.taskID,
    run: journal.run,
    candidate: 'db-composition-candidate',
    authority: 'captured-test-authority',
    owner: 'db-app',
    activity: 'testing',
    check: {
      operation: 'owner-tests',
      parameters: { selectors: [], 'disposable-postgresql': false },
    },
    provider: 'isolated-test-provider',
    runtime: 'isolated-test-runtime',
    fixture: randomUUID(),
    attempt: randomUUID(),
  };
  // An assignment is actual pending work, not a fabricated check outcome.
  // This call fails if setup recorded the digest without installing runtime SQL.
  assert.deepEqual(await requests.assignRequiredCheck(owner, input), input);
}

async function assertRepeat(
  state: Awaited<ReturnType<typeof fixture>>,
  requests: WorkflowRequests,
  caller: { remote: string; principal: string },
  receipts: string[],
) {
  const ledger = () =>
    state.database.query('SELECT id, digest FROM arcnexus_platform.migrations ORDER BY id');
  const before = (await ledger()).rows;
  assert.equal(
    before.find((row) => row.id === requiredCheckMigration.id)?.digest,
    textDigest(requiredCheckMigration.sql),
  );
  const original = await Promise.all(receipts.map((id) => requests.read(caller, id)));
  const execution = original[0]!.execution!;
  const history = await readImportedTimeline(state.database, state.project, execution);
  await verifyPlatformDatabase(state.database);
  await state.setup.migrate();
  await verifyPlatformDatabase(state.database);
  assert.deepEqual((await ledger()).rows, before);
  assert.deepEqual(await Promise.all(receipts.map((id) => requests.read(caller, id))), original);
  assert.deepEqual(await readImportedTimeline(state.database, state.project, execution), history);
  for (const id of receipts) assert.deepEqual(await requests.requiredChecks(caller, id), []);
}
