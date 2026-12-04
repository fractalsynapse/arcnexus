import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Journal } from '../../src/index.js';
import { workflowRequest } from '../../../commands/src/index.js';
import { url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

import { claimed, digest, assertRefused } from '../fixtures/root-fence.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'guide root refusal leaves the receipt unbound before exact admission',
  { skip: !url },
  async (t) => {
    const state = await claimed(t, { command: 'task_plan', objective: 'Exact\nobjective' });
    for (const scope of ['plan:objective', JSON.stringify([randomUUID(), 'plan:objective'])]) {
      assertRefused(() => state.coordination.admit(state.project, 'Exact\nobjective', true, scope));
      assert.equal((await state.requests.read(state.caller, state.id)).execution, null);
    }
    const root = state.coordination.admit(
      state.project,
      'Exact\nobjective',
      true,
      JSON.stringify([state.id, 'plan:objective']),
    );
    assert(root instanceof Journal);
    t.after(() => root.close());
    await state.requests.bind(state.owner, state.id, root.taskID);
    assert.equal((await state.requests.read(state.caller, state.id)).execution, root.taskID);
  },
);

for (const kind of [undefined, 'goals', 'objectives'] as const) {
  for (const revision of ['a'.repeat(40), 'b'.repeat(64)]) {
    test(
      'draft kind=' +
        kind +
        ' revision=' +
        revision.length +
        ': JSONB round-trip retains parsed serialization and rejects a same-target forgery',
      { skip: !url },
      async (t) => {
        const draft = {
          content: '  quoted "value"\nbackslash \\ café\t',
          revision,
          ...(kind ? { kind } : {}),
          id: 'sample',
        };
        const state = await claimed(t, { command: 'task_plan', draft });
        const saved = workflowRequest.parse(
          (await state.requests.read(state.caller, state.id)).request,
        );
        assert(saved.command === 'task_plan' && saved.draft);
        assert.equal(saved.draft.content, draft.content);
        const forged = { ...saved.draft, content: draft.content + '\nchanged' };
        const target = kind === 'objectives' ? 'objective' : 'goal';
        const scope = (value: unknown) =>
          JSON.stringify([state.id, 'plan:' + target + '-edit:' + digest(JSON.stringify(value))]);
        const goal = 'Edit ' + target + ' sample';
        assertRefused(() => state.coordination.admit(state.project, goal, true, scope(forged)));
        assert.equal((await state.requests.read(state.caller, state.id)).execution, null);
        const root = state.coordination.admit(state.project, goal, true, scope(saved.draft));
        assert(root instanceof Journal);
        t.after(() => root.close());
        assert.equal((await state.requests.read(state.caller, state.id)).execution, root.taskID);
      },
    );
  }
}

test(
  'receipt-owned inventory survives allocation before root and stopped-worker reclaim',
  { skip: !url },
  async (t) => {
    const state = await claimed(t, { command: 'task_run' });
    const inventory = [{ id: 'one', priority: 1, body: 'Pinned\noriginal goal' }];
    const round = state.coordination.round(state.project, () => JSON.stringify(inventory));
    const scope = JSON.stringify([state.id, 'task:inventory']);
    const root = state.coordination.admit(
      state.project,
      'Standing goal round ' + round.id,
      true,
      scope,
    );
    assert(root instanceof Journal);
    await state.requests.bind(state.owner, state.id, root.taskID);
    root.record({ inventory: round.inventory });
    root.close();
    assert.equal(await state.requests.recover(state.owner, () => true), true);
    assert.equal((await state.requests.claim(state.owner))?.id, state.id);
    const retained = state.coordination.round(state.project, () =>
      assert.fail('Must reuse pinned inventory'),
    );
    assert.deepEqual(retained, round);
    const resumed = state.coordination.admit(state.project, root.goal, true, scope);
    assert(resumed instanceof Journal);
    t.after(() => resumed.close());
    assert.equal(resumed.taskID, root.taskID);
    assert.notEqual(resumed.run, root.run);
    assertInventoryHistory(resumed, round.inventory);
  },
);

/** Require the exact original inventory observation in recovered history. */
function assertInventoryHistory(journal: Journal, inventory: string) {
  assert(
    journal.retained?.events.some(
      (event) => JSON.stringify(event) === JSON.stringify({ inventory }),
    ),
  );
}

