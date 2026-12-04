import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Journal, WorkflowRequests } from '../../src/index.js';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

/** Open independent readers after public admission and verified cutover of retained state. */
async function retainedRequests(t: TestContext) {
  const state = await fixture(t);
  const root = state.sqlite.admit(state.project, 'Initialize duplicate-admission fixture');
  assert(root instanceof Journal);
  root.record({ answer: 'Original answer\nwith its exact qualification.' });
  root.finish({ kind: 'satisfied' });
  root.close();
  await state.setup.cutover(state.directory, state.project);
  const peer = await connect();
  t.after(() => peer.end());
  return {
    caller: { remote: state.project, principal: 'operator' },
    requests: new WorkflowRequests(state.database),
    reopened: new WorkflowRequests(peer),
  };
}

test(
  'distinct scoped objectives coexist but identical unfinished objectives conflict',
  { skip: !url },
  async (t) => {
    const { caller, requests, reopened } = await retainedRequests(t);
    const input = { command: 'task_plan', objective: 'Preserve answers\nand qualifications.' };
    const id = randomUUID();
    const first = await requests.submit(caller, id, input, 'original');
    const next = { ...input, objective: input.objective + '\nSecond scope.' };
    const other = await requests.submit(caller, randomUUID(), next, 'original');
    assert.notEqual(first.id, other.id);
    await assert.rejects(reopened.submit(caller, randomUUID(), input, 'changed'));
    assert.deepEqual(await reopened.submit(caller, id, input, 'original'), first);
    const ids = (await reopened.list(caller)).map(({ id: receipt }) => receipt).sort();
    assert.deepEqual(ids, [id, other.id].sort());
    assert.deepEqual((await reopened.read(caller, id)).request, input);
    assert.deepEqual((await reopened.read(caller, other.id)).request, next);
    assert.equal((await reopened.read(caller, id)).revision, 'original');
  },
);

test(
  'unfinished Refine totals cannot bypass duplicate identity across revisions',
  { skip: !url },
  async (t) => {
    const { caller, requests, reopened } = await retainedRequests(t);
    const input = { command: 'refine', rounds: '3' };
    const first = await requests.submit(caller, randomUUID(), input, 'original');
    const changed = { command: 'refine', rounds: '4' };
    await assert.rejects(reopened.submit(caller, randomUUID(), changed, 'changed'));
    assert.deepEqual(await reopened.read(caller, first.id), first);
    assert.equal((await reopened.list(caller)).length, 1);
  },
);

test(
  'inventory Run retains one unfinished receipt across staging revisions',
  { skip: !url },
  async (t) => {
    const { caller, requests, reopened } = await retainedRequests(t);
    const input = { command: 'task_run' };
    const first = await requests.submit(caller, randomUUID(), input, 'original');
    await assert.rejects(reopened.submit(caller, randomUUID(), input, 'changed'));
    assert.deepEqual(await reopened.read(caller, first.id), first);
    assert.equal((await reopened.list(caller)).length, 1);
  },
);
