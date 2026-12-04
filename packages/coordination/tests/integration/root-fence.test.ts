import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';
import { workflowRequest } from '../../../commands/src/index.js';
import { fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

/** Claim a command after cutting over an actual retained SQLite journal. */
async function claimed(t: TestContext, input: unknown) {
  const state = await fixture(t);
  const seed = state.sqlite.admit(state.project, 'Retained root-fence history');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await state.setup.cutover(state.directory, state.project);
  const requests = new WorkflowRequests(state.database);
  const caller = { remote: state.project, principal: 'operator' };
  const id = randomUUID();
  await requests.submit(caller, id, workflowRequest.parse(input), 'captured');
  const owner = { remote: state.project, worker: randomUUID(), request: id, revision: 'captured' };
  assert.equal((await requests.claim(owner))?.id, id);
  const coordination = hostedProjectCoordination({
    project: state.project,
    worker: owner.worker,
    request: id,
    connectionString: url!,
    exclusivePublication: true,
  });
  return { ...state, requests, caller, id, owner, coordination };
}

/** Hash exactly the compact parsed producer bytes, including string whitespace. */
function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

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
        assertRefused(() =>
          state.coordination.admit(
            state.project,
            'Edit ' + target + ' sample',
            true,
            scope(forged),
          ),
        );
        assert.equal((await state.requests.read(state.caller, state.id)).execution, null);
        const root = state.coordination.admit(
          state.project,
          'Edit ' + target + ' sample',
          true,
          scope(saved.draft),
        );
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

/** Close an unexpected writer while preserving the refusal assertion on the old base. */
function assertRefused(
  admit: () => ReturnType<ReturnType<typeof hostedProjectCoordination>['admit']>,
) {
  let admitted: ReturnType<ReturnType<typeof hostedProjectCoordination>['admit']>;
  try {
    assert.throws(() => {
      admitted = admit();
    });
  } finally {
    if (admitted instanceof Journal) admitted.close();
  }
}
