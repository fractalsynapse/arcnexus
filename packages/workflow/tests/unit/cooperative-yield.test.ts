import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  RefinementResult,
  RefinementYieldAcknowledgment,
  RefinementYieldBoundary,
  RefinementYieldResult,
  TaskOutcome,
  TaskSession,
} from '../../src/index.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

const phase: RefinementYieldBoundary = {
  invocation: 'refine:retained',
  admission: 'admission:foreground',
  completed: { kind: 'phase', round: '1', phase: 'Plan' },
  child: {
    identity: 'child:plan:1',
    outcome: { kind: 'planned', commit: 'revision:plan', summary: 'Assessed', evidence: ['plan'] },
  },
  continuation: {
    total: '3',
    round: '1',
    position: { phase: 'Architect' },
    inventory: { kind: 'uncaptured' },
  },
  reconciliation: ['effects:plan:reconciled'],
};

test('the public declaration carries phase acknowledgment without terminal completion', async () => {
  const acknowledgment: RefinementYieldAcknowledgment = {
    receipt: 'yield:plan:1',
    boundary: phase,
    evidence: ['journal:ack:plan'],
  };
  const port: Pick<TaskSession, 'acknowledgeYield'> = {
    acknowledgeYield: async () => acknowledgment,
  };
  const first = await port.acknowledgeYield!(phase);
  const replay = await port.acknowledgeYield!(phase);
  assert.strictEqual(replay, first);
  const result: RefinementResult = { kind: 'yielded', acknowledgment: first!, evidence: ['ack'] };
  assert.deepEqual(result.acknowledgment, acknowledgment);
  assert.deepEqual(result.acknowledgment.boundary, phase);
  assert.equal(result.acknowledgment.boundary.continuation.inventory.kind, 'uncaptured');
});

const boundary: RefinementYieldBoundary = {
  ...phase,
  completed: { kind: 'goal', round: '2', goal: 0 },
  child: {
    identity: 'child:goal:first',
    outcome: { kind: 'satisfied', commit: 'revision:goal', summary: 'Measured', evidence: ['goal'] },
  },
  continuation: {
    total: '3',
    round: '2',
    position: { phase: 'Run', goal: 1 },
    inventory: {
      kind: 'captured',
      identity: 'inventory:2',
      goals: [
        { id: 'first', priority: 1, body: 'First approved goal' },
        { id: 'second', priority: 2, body: 'Second approved goal' },
      ],
    },
  },
  reconciliation: ['effects:goal:reconciled'],
};

test('the goal fixture preserves pinned ordered inventory and its first unfinished cursor', () => {
  const result: RefinementYieldResult = {
    kind: 'yielded',
    acknowledgment: { receipt: 'yield:goal:0', boundary, evidence: ['journal:ack:goal'] },
    evidence: ['journal:ack:goal'],
  };
  assert.deepEqual(result.acknowledgment.boundary, boundary);
  assert.deepEqual(boundary.continuation.position, { phase: 'Run', goal: 1 });
  assert.deepEqual(boundary.continuation.inventory, {
    kind: 'captured',
    identity: 'inventory:2',
    goals: [
      { id: 'first', priority: 1, body: 'First approved goal' },
      { id: 'second', priority: 2, body: 'Second approved goal' },
    ],
  });
});

/** Compile negative public shapes without exercising an unimplemented host operation. */
function rejectInvalidDeclarations(result: RefinementYieldResult) {
  // @ts-expect-error A yield cannot be passed to terminal finish.
  const terminal: TaskOutcome = result;
  const cancelled = { kind: 'cancelled', reason: 'Stop', evidence: [] } as const;
  // @ts-expect-error An interrupted child cannot acknowledge successful completion.
  const interrupted: RefinementYieldBoundary['child']['outcome'] = cancelled;
  // @ts-expect-error The first unfinished position cannot be terminal completion.
  const completed: RefinementYieldBoundary['continuation']['position'] = { phase: 'complete' };
  // @ts-expect-error An active child is not a completed phase or goal.
  const active: RefinementYieldBoundary['completed'] = { kind: 'active', round: '1', phase: 'Plan' };
  return { terminal, interrupted, completed, active };
}

void rejectInvalidDeclarations;
