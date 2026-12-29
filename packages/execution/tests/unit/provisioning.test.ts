import assert from 'node:assert/strict';
import test from 'node:test';
import { supplierAssignment } from '../../src/supplier-context.js';
import { isolatedTrial } from '../../src/provisioning.js';
import type { HostTask } from '../../src/index.js';
import type { Milestone } from '../../../direction/src/index.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

const fixture = {
  service: 'archive',
  revision: 'a'.repeat(40),
  entry: '/mount/entry',
  sha256: 'b'.repeat(64),
  lockSha256: 'c'.repeat(64),
};
const node = {
  id: 'books',
  owner: 'library',
  criteria: [],
  steps: [{ activity: 'design', checklist: [] }],
} as Milestone;

function inspect(service: string, revision = fixture.revision) {
  const shell = { verification: [], optionalChecks: ['prove'], checkServices: { prove: service } };
  const event = {
    contributionNode: node.id,
    developmentServices: { status: 0, predecessor: fixture },
  };
  const task = {
    config: { capture: { source: { revision } } },
    capture: { inspectVerification: () => ({ grants: { shell } }) },
    observations: () => [event],
    history: () => [],
  } as unknown as HostTask;
  return supplierAssignment(task, [], node, 'design', undefined);
}

test('EX-16 available check-scoped inputs precede supplier selection and confer no test result', () => {
  assert.deepEqual(inspect('archive').provisioning?.checks, [
    { command: 'prove', predecessor: fixture },
  ]);
  assert.equal(inspect('foreign').provisioning, undefined);
  assert.equal(inspect('archive', 'd'.repeat(40)).provisioning, undefined);
});

function answeredGate() {
  const actor = { component: 'dispatch', activity: 'allocate' };
  const activation = {
    milestone: node.id,
    owner: node.owner,
    step: 'design',
    index: 0,
    outcome: { kind: 'escalation', reason: 'missing archive proof' },
  };
  const proof = {
    action: 'resumeEscalation',
    activation,
    ordinal: 1,
    receipt: 'ticket',
    execution: 'session',
    authority: fixture.revision,
    branch: 'books-work',
    head: 'checkpoint',
    trialStartedAt: Date.now(),
    observations: 'Two simultaneous writes preserved the earlier edition.',
  };
  const gate = {
    scope: 'scope',
    question: 'Archive evidence?',
    answer: JSON.stringify(proof),
    evidence: 'record',
  };
  return { actor, activation, proof, gate };
}

function heldArchive() {
  const { actor, activation, proof, gate } = answeredGate();
  const events: object[] = [
    { plan: { milestones: [node] } },
    { position: { activities: { books: 0 } } },
    {
      contributionNode: node.id,
      contributionBranch: proof.branch,
      contributionConfirmed: proof.head,
    },
    { activation },
    { actor, clarification: gate },
    { outcome: { kind: 'blocked', reason: gate.question } },
  ];
  const task = {
    config: { localExploration: {} },
    journal: { stagingReceipt: proof.receipt },
    capture: { project: { director: actor }, source: { revision: proof.authority } },
    taskID: proof.execution,
    evidence: [gate.evidence],
    observations: () => events,
    history: () => events,
    note: (e: object) => events.push(e),
  } as unknown as HostTask;
  return { task, proof, gate, events };
}

test('an answered escalation starts a separate isolated trial and exposes observations only to the requester', async () => {
  const { task, proof, gate, events } = heldArchive();
  const run = () => isolatedTrial(task, new AbortController().signal);
  const assignment = (activity: string) => supplierAssignment(task, [], node, activity, undefined);
  assert.deepEqual(await run(), {
    node: node.id,
    startedAt: proof.trialStartedAt,
    evidence: gate.evidence,
  });
  assert.match(JSON.stringify(assignment('design')), /Two simultaneous writes/);
  assert.doesNotMatch(JSON.stringify(assignment('review')), /Two simultaneous writes/);
  const count = events.length;
  await run();
  assert.equal(events.length, count);
  for (const key of ['authority', 'head', 'branch', 'receipt', 'execution', 'ordinal']) {
    gate.answer = JSON.stringify({ ...proof, [key]: key === 'ordinal' ? 2 : 'wrong' });
    await assert.rejects(run());
  }
});
