import assert from 'node:assert/strict';
import test from 'node:test';
import { executionVerification } from '../../src/execution-verification.js';
import { executionDelivery } from '../../src/execution-delivery.js';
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

test('current council review activity is recognized through its reviewer role', () => {
  const frames = [
    frame(1, { verification: { checks: [{ status: 0 }] } }),
    frame(2, {
      nativeStarted: { role: 'reviewer', component: 'reviewer', activity: 'security' },
    }),
  ];
  const plan = { ...selection, phase: 'plan' } as const;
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

test('new candidate verification clears the previous candidate’s staging failure', () => {
  const frames = [
    frame(1, { verdict: { kind: 'accepted' }, publicationCheckFailure: {} }),
    frame(2, { verification: { checks: [{ status: null }] } }),
    frame(3, { verdict: { kind: 'blocked' } }),
  ];
  const progress = executionVerification(frames, {
    ...selection,
    active: false,
    outcome: { kind: 'blocked' },
  });
  assert.equal(progress.checks?.state, 'failed');
  assert.equal(progress.staging, undefined);
});

test('single-objective approval uses the host record and ignores model text', () => {
  const plan = { ...selection, phase: 'plan' } as const;
  const frames = [frame(1, { objectiveChangeReview: { state: 'waiting' } })];
  assert.equal(executionVerification(frames, plan).approval?.state, 'active');
  frames.push(
    frame(2, { nativeEvent: { event: { item: { text: 'Objective change approved' } } } }),
  );
  assert.equal(executionVerification(frames, plan).approval?.state, 'active');
  frames.push(
    frame(3, {
      phase: 'planning',
      message: 'Objective change approved',
      evidence: ['retained/4-objective-decision.md'],
    }),
  );
  assert.equal(executionVerification(frames, plan).approval?.state, 'passed');
  frames.push(frame(4, { objectiveChangeReview: { state: 'declined' } }));
  assert.equal(executionVerification(frames, plan).approval?.state, 'failed');
});

const publication = { branch: '12-task', issue: '12', target: 'staging', head: 'exact-head' };
const url = 'https://github.com/example/project/pull/13';
const pull = { url, head: publication.head, target: publication.target, state: 'open' };
const publicationFrames = [
  frame(
    1,
    { issue: '99', publication, editReceipt: { path: 'supplier.md' } },
    { ...child, run: 2 },
  ),
  frame(2, { architectureDelivery: proposal.id }),
  frame(3, { publication, editReceipt: { path: 'architecture.md' } }, child),
];

test('host-applied edits appear once and invalidate prior candidate evidence', () => {
  const accepted = frame(
    4,
    { verdict: { kind: 'accepted' }, publicationVerification: { confirmedPull: pull } },
    child,
  );
  const changes = frame(
    5,
    {
      owner: 'execution',
      activity: 'implementation',
      edits: [{ path: 'architecture.md' }, { path: 'host-record.md' }],
    },
    child,
  );
  const events = [...publicationFrames, accepted];
  assert.equal(executionVerification(events, selection).review?.state, 'passed');
  assert.equal(executionDelivery(events, root.taskID, 'architect', null).pull?.url, url);
  events.push(changes);
  assert.deepEqual(executionDelivery(events, root.taskID, 'architect', null), {
    issue: '12',
    changedPaths: ['architecture.md', 'host-record.md'],
    pull: undefined,
  });
  assert.equal(executionVerification(events, selection).review, undefined);
});

test('delivery links exclude supplier tasks and require the pinned PR head and target', () => {
  for (const unrelated of [
    { ...pull, target: 'main', state: 'merged' },
    { ...pull, head: 'other' },
  ]) {
    const observed = frame(
      4,
      { publicationObserved: { branch: publication.branch, pull: unrelated } },
      child,
    );
    assert.deepEqual(
      executionDelivery([...publicationFrames, observed], root.taskID, 'architect', null),
      {
        issue: '12',
        changedPaths: ['architecture.md'],
        pull: undefined,
      },
    );
  }
});

test('a matching staging PR is available while hosted checks run', () => {
  const pending = frame(
    4,
    { publicationVerificationPending: { head: publication.head, pr: url, pull } },
    child,
  );
  assert.deepEqual(
    executionDelivery([...publicationFrames, pending], root.taskID, 'architect', null).pull,
    {
      url,
      state: 'open',
    },
  );
});

test('a provider hold withdraws the previous PR until its identity is observed again', () => {
  const observed = { publicationObserved: { branch: publication.branch, pull } };
  const frames = [
    ...publicationFrames,
    frame(4, observed, child),
    frame(5, { publicationHold: { branch: publication.branch, head: publication.head } }, child),
  ];
  assert.equal(executionDelivery(frames, root.taskID, 'architect', null).pull, undefined);
  frames.push(frame(6, observed, child));
  assert.equal(executionDelivery(frames, root.taskID, 'architect', null).pull?.url, url);
});

function frame(
  sequence: number,
  observation: unknown,
  scope: Pick<JournalEvent, 'run' | 'taskID' | 'parent'> = root,
): JournalEvent {
  return { ...scope, sequence: String(sequence), goalID: 'goal', timestamp: null, observation };
}
