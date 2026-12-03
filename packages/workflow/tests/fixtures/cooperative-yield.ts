/** Historical #817 consumer assertions compiled before declarations are installed. */
export const consumer = `
import type {
  RefinementYieldBoundary, RefinementYieldAcknowledgment, RefinementYieldResult,
  RefinementResult, TaskOutcome, TaskSession
} from '../../src/index.js';

const phase: RefinementYieldBoundary = {
  invocation: 'refine:retained',
  admission: 'admission:foreground',
  completed: { kind: 'phase', round: '1', phase: 'Plan' },
  child: {
    identity: 'child:plan:1',
    outcome: { kind: 'planned', commit: 'revision:plan', summary: 'Assessed', evidence: ['plan'] },
  },
  continuation: {
    total: '3', round: '1', position: { phase: 'Architect' },
    inventory: { kind: 'uncaptured' },
  },
  reconciliation: ['effects:plan:reconciled'],
};
const goal: RefinementYieldBoundary = {
  ...phase,
  completed: { kind: 'goal', round: '2', goal: 0 },
  child: {
    identity: 'child:goal:first',
    outcome: { kind: 'satisfied', commit: 'goal:rev', summary: 'Measured', evidence: ['goal'] },
  },
  continuation: {
    total: '3', round: '2', position: { phase: 'Run', goal: 1 },
    inventory: {
      kind: 'captured', identity: 'inventory:2',
      goals: [
        { id: 'first', priority: 1, body: 'First approved goal' },
        { id: 'second', priority: 2, body: 'Second approved goal' },
      ],
    },
  },
};
const acknowledgment: RefinementYieldAcknowledgment = {
  receipt: 'yield:goal:0', boundary: goal, evidence: ['journal:ack:goal'],
};
const port: Pick<TaskSession, 'acknowledgeYield'> = {
  acknowledgeYield: async () => acknowledgment,
};
const absent: Pick<TaskSession, 'acknowledgeYield'> = {};
const refused: Pick<TaskSession, 'acknowledgeYield'> = {
  acknowledgeYield: async () => undefined,
};
const yielded: RefinementYieldResult = {
  kind: 'yielded', acknowledgment, evidence: ['journal:ack:goal'],
};
const result: RefinementResult = yielded;
const terminal: RefinementResult = phase.child.outcome;
// @ts-expect-error A yield must not enter terminal finish.
const finished: TaskOutcome = yielded;
// @ts-expect-error Interrupted children cannot represent successful completion.
const interrupted: RefinementYieldBoundary['child']['outcome'] = { kind: 'cancelled', reason: 'Stop', evidence: [] };
// @ts-expect-error Continuation must name unfinished work.
const completed: RefinementYieldBoundary['continuation']['position'] = { phase: 'complete' };
// @ts-expect-error An active child is not a completed boundary.
const active: RefinementYieldBoundary['completed'] = { kind: 'active', round: '1', phase: 'Plan' };
void [port, absent, refused, result, terminal, finished, interrupted, completed, active];
`;
