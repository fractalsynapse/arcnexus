import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Journal, WorkflowRequests } from '../../src/index.js';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'scoped Plan retains a distinct queued receipt while Refine remains unfinished',
  { skip: !url },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    const native = sqlite.admit(project, 'Initialize admission fixture');
    assert(native instanceof Journal);
    native.finish({ kind: 'satisfied' });
    native.close();
    await setup.cutover(directory, project);
    const caller = { remote: project, principal: 'operator' };
    const requests = new WorkflowRequests(database);
    const background = await requests.submit(
      caller,
      randomUUID(),
      { command: 'refine', rounds: '3' },
      'pinned-revision',
    );
    const id = randomUUID();
    const input = { command: 'task_plan', objective: 'Repair the focused admission defect' };
    const focused = await requests.submit(caller, id, input, 'pinned-revision');
    assert.notEqual(focused.id, background.id);
    assert.equal(focused.state, 'queued');
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = new WorkflowRequests(peer);
    assert.deepEqual((await reopened.read(caller, id)).request, input);
    assert.equal((await reopened.read(caller, id)).revision, 'pinned-revision');
    assert.equal((await reopened.read(caller, background.id)).state, 'queued');
    assert.equal((await reopened.submit(caller, id, input, 'pinned-revision')).id, id);
  },
);
