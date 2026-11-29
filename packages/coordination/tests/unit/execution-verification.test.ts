import assert from 'node:assert/strict';
import test from 'node:test';
import { executionVerification } from '../../src/execution-verification.js';
import type { JournalEvent } from '../../src/journal-types.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['regression'] } as const;

const root = { taskID: 'architect', run: 1 };
const child = { taskID: 'delivery', run: 3, parent: 1 };
const selection = {
  execution: root.taskID,
  phase: 'architect',
  active: true,
  outcome: null,
} as const;
const proposal = { id: 'approved-batch', baseline: 'captured-revision' };

test('Architect separates exact approval from supplier and staging evidence', () => {
  const frames = [
    frame(1, { architectureProposal: { proposal } }),
    frame(2, { architectureDecision: { ...proposal, id: 'older', action: 'approve' } }),
    frame(3, { verdict: { kind: 'accepted' }, publicationVerification: {} }, { ...child, run: 2 }),
  ];
  assert.deepEqual(executionVerification(frames, selection), {
    approval: { state: 'active', detail: 'Awaiting approval' },
  });
  frames.push(
    frame(4, { architectureDecision: { ...proposal, action: 'approve' } }),
    frame(5, { check: { id: 'architecture-ownership', status: 0 } }),
    frame(6, { architectureDelivery: proposal.id }),
    frame(7, { verdict: { kind: 'accepted' }, publicationVerification: {} }, child),
  );
  assert.deepEqual(executionVerification(frames, selection), {
    approval: { state: 'passed', detail: 'Approved' },
    ownership: { state: 'passed', detail: 'Passed' },
    review: { state: 'passed', detail: 'Accepted' },
    staging: { state: 'active', detail: 'PR checks passed · Confirming staging' },
  });
});

test('recorded staging checks can fail and only verified delivery completes staging', () => {
  const frames = [frame(1, { publicationCheckFailure: {} })];
  assert.deepEqual(executionVerification(frames, selection).staging, {
    state: 'failed',
    detail: 'Staging checks failed',
  });
  const resumed = [...frames, frame(2, { publicationVerificationPending: {} })];
  assert.equal(executionVerification(resumed, selection).staging?.state, 'active');
  assert.equal(
    executionVerification(resumed, { ...selection, active: false }).staging?.state,
    'pending',
  );
  assert.equal(
    executionVerification(resumed, { ...selection, active: false, outcome: { kind: 'merged' } })
      .staging?.state,
    'passed',
  );
});

test('Plan preserves recorded check failure and independent review activity', () => {
  const frames = [
    frame(1, { verification: { checks: [{ status: 0 }, { status: 1 }] } }),
    frame(2, { nativeStarted: { component: 'reviewer', activity: 'assessment' } }),
  ];
  const plan = { ...selection, phase: 'plan' } as const;
  assert.equal(executionVerification(frames, plan).checks?.state, 'failed');
  assert.equal(executionVerification(frames, plan).review?.state, 'active');
});

test('a cancelled run does not continue to pulse at the old approval gate', () => {
  const frames = [frame(1, { architectureProposal: { proposal } })];
  for (const [kind, expected] of [
    ['blocked', 'active'],
    ['cancelled', 'pending'],
  ]) {
    assert.equal(
      executionVerification(frames, { ...selection, active: false, outcome: { kind } }).approval
        ?.state,
      expected,
    );
  }
});

function frame(
  sequence: number,
  observation: unknown,
  scope: Pick<JournalEvent, 'run' | 'taskID' | 'parent'> = root,
): JournalEvent {
  return { ...scope, sequence: String(sequence), goalID: 'goal', timestamp: null, observation };
}
