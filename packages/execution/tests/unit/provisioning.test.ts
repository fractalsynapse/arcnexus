import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../../src/git.js';
import { missingPrediction } from '../../src/sequence-replay.js';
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
    answer: { activation: proof.activation, ordinal: proof.ordinal },
  });
  assert.doesNotMatch(JSON.stringify(assignment('design')), /Two simultaneous writes/);
  events.push(trialRecord(gate.evidence));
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

function archiveBase(root: string) {
  git(root, 'init', '-b', 'books-work');
  git(
    root,
    '-c',
    'user.name=Archive',
    '-c',
    'user.email=archive@example.org',
    'commit',
    '--allow-empty',
    '-m',
    'Base',
  );
  return git(root, 'rev-parse', 'HEAD');
}
function unchangedArchive(root: string) {
  const state = heldArchive();
  const { task, gate, events, proof } = state;
  const head = archiveBase(root);
  proof.head = head;
  const milestone = { ...node, criteria: [{ id: 'read', description: 'Read existing archive' }] };
  const capture = {
    ...task.capture,
    source: { revision: proof.authority, root },
    components: {
      library: { activityFlow: { verification: { after: 'review', regression: 'required' } } },
    },
  };
  Object.assign(task, { capture, config: { ...task.config, capture }, worktree: root });
  events[0] = { plan: { milestones: [milestone] } };
  const source = retainArchiveProof(state);
  const evidenceOnly = { source, base: head, criteria: milestone.criteria };
  gate.answer = JSON.stringify({ ...proof, evidenceOnly });
  return { ...state, milestone, evidenceOnly };
}

test('evidence-only clearance is bound to the original acceptance, recorded proof and exact unchanged tree', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { task, gate, milestone, proof, evidenceOnly, events } = unchangedArchive(root);
  const run = () => isolatedTrial(task, new AbortController().signal);
  const needsPrediction = () => missingPrediction(task, milestone, 'implementation');
  assert(needsPrediction());
  await run();
  assert(needsPrediction());
  events.push(trialRecord(gate.evidence, 'foreign'), trialRecord('different'));
  assert(needsPrediction());
  events.push(trialRecord(gate.evidence));
  assert(!needsPrediction());
  assert.match(
    JSON.stringify(supplierAssignment(task, [], milestone, 'review', undefined)),
    /Two simultaneous writes/,
  );
  for (const patch of [{ criteria: [] }, { base: 'wrong' }, { source: 'unverified' }]) {
    gate.answer = JSON.stringify({ ...proof, evidenceOnly: { ...evidenceOnly, ...patch } });
    await assert.rejects(run());
  }
  writeFileSync(join(root, 'behavior.ts'), 'export const changed=true');
  assert(needsPrediction());
});

function retainArchiveProof({ task, proof, events }: ReturnType<typeof heldArchive>) {
  const { head } = proof;
  const source = 'archive-proof';
  task.evidence.push(source);
  const binding = { id: node.id, owner: node.owner, branch: proof.branch, base: head };

  events.splice(
    2,
    1,
    { contributionWorkspace: binding },
    { contributionNode: node.id, contributionBranch: proof.branch, contributionConfirmed: head },
    {
      operatorObservation: {
        milestone: node.id,
        owner: node.owner,
        step: 'design',
        authority: proof.authority,
        head,
        observations: proof.observations,
        evidence: source,
      },
    },
    trialRecord(source),
  );
  return source;
}

function trialRecord(evidence: string, milestone = node.id) {
  return { milestoneTiming: { phase: 'trial', node: milestone, evidence } };
}

test('only an admitted ordinary answer restores correction and prediction after frozen work', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { task, gate, milestone, proof, events } = unchangedArchive(root);
  const run = () => isolatedTrial(task, t.signal);
  await run();
  events.push(trialRecord(gate.evidence));
  gate.evidence = 'repair';
  task.evidence.push(gate.evidence);
  gate.answer = JSON.stringify(proof);
  await run();
  assert(!missingPrediction(task, milestone, 'implementation'));
  events.push(trialRecord(gate.evidence));
  assert(missingPrediction(task, milestone, 'implementation'));
  assert.doesNotMatch(
    JSON.stringify(supplierAssignment(task, [], milestone, 'review', undefined)),
    /Evidence only/,
  );
});

test('an opening escalation can resume before any position was saved', async (t) => {
  const { task, events } = heldArchive();
  events.splice(1, 1);
  const trial = await isolatedTrial(task, t.signal);
  assert(trial && 'answer' in trial);
});

test('an interrupted checked edit after answer admission does not restart the trial', async (t) => {
  const { task, events, proof } = heldArchive();
  const trial = await isolatedTrial(task, t.signal);
  assert(trial && 'answer' in trial);
  events.push(
    { milestoneTiming: { ...trial, phase: 'trial' } },
    {
      contributionNode: node.id,
      contributionBranch: proof.branch,
      contributionConfirmed: 'edited',
    },
  );
  assert.equal(await isolatedTrial(task, t.signal), undefined);
});

test('an untouched opening branch needs its recorded base and live matching ref', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { task, gate, proof, events } = heldArchive();
  const base = archiveBase(root);
  Object.assign(task.capture.source, { root });
  events.splice(1, 2, {
    contributionWorkspace: { id: node.id, owner: node.owner, branch: proof.branch, base },
  });
  gate.answer = JSON.stringify({ ...proof, head: base });
  await isolatedTrial(task, t.signal);
  git(
    root,
    '-c',
    'user.name=Archive',
    '-c',
    'user.email=archive@example.org',
    'commit',
    '--allow-empty',
    '-m',
    'Changed',
  );
  await assert.rejects(isolatedTrial(task, t.signal));
});

test('a committed local rewind retires a frozen disposition and restores prediction', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { task, gate, milestone, events } = unchangedArchive(root);
  await isolatedTrial(task, t.signal);
  events.push(trialRecord(gate.evidence));
  const repair = { milestone: node.id, activity: 'design' };
  events.push({ position: {}, repair: { ...repair, milestone: 'foreign' } });
  assert(!missingPrediction(task, milestone, 'implementation'));
  events.push({ position: {}, repair });
  assert(missingPrediction(task, milestone, 'implementation'));
});
