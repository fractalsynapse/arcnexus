import assert from 'node:assert/strict';
import type { CapacityDecision } from '../../../../apps/launcher/src/index.js';
import { capacity } from '../../../../apps/launcher/src/index.js';
import type { HostAssignment } from '../../../../apps/launcher/src/index.js';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Journal, WorkflowRequests, hostedProjectCoordination } from '../../src/index.js';
import type {
  RefinementYieldBoundary,
  RefinementYieldAcknowledgment,
} from '../../../workflow/src/index.js';
import { connect, fixture, url } from '../../../../apps/db/tests/fixtures/hosted-coordination.js';

export const suite = { owner: 'coordination', level: 'integration', tags: ['postgresql'] } as const;

test(
  'hosted Refine retains completed child and pinned inventory for yield recovery',
  { skip: !url },
  async (t) => {
    const { coordination, project, root, id, caller } = await admittedRefinement(t);
    const boundary = retainedBoundary(coordination, project, root, id);
    const peer = await connect();
    t.after(() => peer.end());
    const reader = new WorkflowRequests(peer);
    assertReconciliation(reader);
    assert.equal(await reader.reconcileYield('operator', id, boundary), undefined);
    assert.equal((await reader.read(caller, id)).state, 'running');
    assert.deepEqual(root.childEvents('First approved goal', goalScope(root)), [
      { outcome: boundary.child.outcome },
    ]);
  },
);

const goals = [
  { id: 'first', priority: 1, body: 'First approved goal' },
  { id: 'second', priority: 2, body: 'Second approved goal' },
];

function goalScope(root: Journal) {
  return 'refine:' + root.taskID + ':round:1:goal:first';
}

function retainedBoundary(
  coordination: ReturnType<typeof hostedProjectCoordination>,
  project: string,
  root: Journal,
  admission: string,
): RefinementYieldBoundary {
  const round = coordination.round(
    project,
    () => JSON.stringify(goals),
    'refine:' + root.taskID + ':1',
  );
  const child = completedGoal(root, goals);
  assert.deepEqual(JSON.parse(round.inventory), goals);
  return {
    invocation: root.taskID,
    admission,
    completed: { kind: 'goal', round: '1', goal: 0 },
    child,
    continuation: {
      total: '3',
      round: '1',
      position: { phase: 'Run', goal: 1 },
      inventory: { kind: 'captured', identity: String(round.id), goals },
    },
    reconciliation: [],
  };
}

function assertReconciliation(value: object): asserts value is WorkflowRequests & {
  reconcileYield(
    principal: string,
    receipt: string,
    boundary: RefinementYieldBoundary,
  ): Promise<RefinementYieldAcknowledgment | undefined>;
} {
  assert(
    'reconcileYield' in value && typeof value.reconcileYield === 'function',
    'Coordination must expose settled yield reconciliation independently of the failed writer',
  );
}

async function admittedRefinement(t: TestContext) {
  const { directory, database, project, setup, sqlite } = await fixture(t);
  await cutover({ directory, database, project, setup, sqlite });
  const requests = new WorkflowRequests(database);
  const caller = { remote: project, principal: 'operator' };
  const id = randomUUID();
  await requests.submit(caller, id, { command: 'refine', rounds: '3' }, 'yield-revision');
  const owner = {
    remote: project,
    worker: randomUUID(),
    request: id,
    revision: 'yield-revision',
  };
  assert.equal((await requests.claim(owner))?.id, id);
  const coordination = hostedProjectCoordination({
    project,
    worker: owner.worker,
    request: id,
    connectionString: url!,
  });
  const root = coordination.admit(project, 'Continuous refinement', true, 'refine', true);
  assert(root instanceof Journal, 'Refine must admit an isolated receipt-scoped root');
  t.after(() => root.close());
  await requests.bind(owner, id, root.taskID);
  assert.equal((await requests.read(caller, id)).execution, root.taskID);
  return { coordination, project, root, id, caller };
}

async function cutover({ directory, project, setup, sqlite }: Awaited<ReturnType<typeof fixture>>) {
  const seed = sqlite.admit(project, 'Initialize yield recovery fixture');
  assert(seed instanceof Journal);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  await setup.cutover(directory, project);
}

function completedGoal(
  root: Journal,
  goals: readonly { id: string; priority: number; body: string }[],
) {
  const child = root.child(goals[0]!.body, goalScope(root));
  assert(child instanceof Journal);
  const outcome = {
    kind: 'satisfied',
    commit: 'evaluated-revision',
    summary: 'First goal verified\nSecond remains pending',
    evidence: [],
  } as const;
  child.finish(outcome);
  child.close();
  root.record({
    refinement: {
      invocation: root.taskID,
      total: '3',
      round: '1',
      phase: 'Run',
      goal: 1,
      inventory: goals,
    },
  });
  return { identity: child.taskID, outcome };
}
