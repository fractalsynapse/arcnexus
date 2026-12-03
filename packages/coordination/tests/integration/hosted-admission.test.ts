import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';
import { Journal, WorkflowRequests } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'focused hosted work is admitted while Refine remains unfinished across reopen',
  { skip: !url && 'ARC_TEST_DATABASE_URL is unavailable; no PostgreSQL criterion is established' },
  async (t) => {
    const { directory, database, project, setup, sqlite } = await fixture(t);
    const initial = sqlite.admit(project, 'Initialize admission regression');
    assert.ok(initial instanceof Journal);
    initial.finish({ kind: 'satisfied' });
    initial.close();
    await setup.cutover(directory, project);
    const requests = new WorkflowRequests(database);
    const caller = { remote: project, principal: 'operator' };
    const id = randomUUID();
    const input = { command: 'refine', rounds: 1 };
    const retained = await requests.submit(caller, id, input, 'revision');
    assert.equal(retained.state, 'queued');
    const peer = await connect();
    t.after(() => peer.end());
    const reopened = new WorkflowRequests(peer);
    assert.deepEqual((await reopened.read(caller, id)).request, input);
    assert.equal(
      await reopened.acceptsIndependentTask(caller),
      true,
      'Unfinished hosted Refine must not reserve the project against focused work',
    );
    const focused = randomUUID();
    const goal = { command: 'task_run', goal: 'Repair the scoped browser receipt defect' };
    assert.equal((await reopened.submit(caller, focused, goal, 'revision')).id, focused);
    assert.deepEqual((await requests.read(caller, id)).request, input);
  },
);
