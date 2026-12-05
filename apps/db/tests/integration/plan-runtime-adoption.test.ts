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

async function failedPlan(t: TestContext, extra?: object) {
  const state = await fixture(t);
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
  await requests.submit(
    caller,
    owner.request,
    { command: 'task_plan', mode: 'recommend-objectives' },
    revision,
  );
  assert(await requests.claim(owner));
  const execution = recordPlan(state.database.fixtureUrl, owner, extra);
  await requests.bind(owner, owner.request, execution);
  await requests.settle(owner, owner.request, {
    kind: 'failed',
    reason: 'Plan preparation failed',
  });
  const stopped = await requests.read(caller, owner.request);
  const approval = approveReplacement(stopped, caller.principal, execution);
  return { ...state, requests, caller, owner, approval };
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

function recordPlan(
  connectionString: string,
  owner: { remote: string; worker: string; request: string },
  extra?: object,
) {
  const journal = hostedProjectCoordination({
    project: owner.remote,
    worker: owner.worker,
    request: owner.request,
    connectionString,
    exclusivePublication: true,
  }).admit(owner.remote, 'Align the retained objective');
  assert(journal instanceof Journal);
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
