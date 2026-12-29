import { existsSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../../src/edits.js';
import { git } from '../../src/git.js';
import { missingPrediction } from '../../src/sequence-replay.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { supplierAssignment } from '../../src/supplier-context.js';
import { isolatedTrial } from '../../src/provisioning.js';
import { ContributionWorkspace } from '../../src/milestone-workspace.js';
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
    startNewAttempt: true,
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

function heldArchive(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = archiveState(root);
  const { task, proof, gate, events } = state;
  proof.head = archiveBase(root);
  gate.answer = JSON.stringify(proof);
  const binding = {
    id: node.id,
    owner: node.owner,
    branch: proof.branch,
    base: proof.head,
    run: 1,
  };
  events.splice(
    2,
    0,
    { contributionWorkspace: binding },
    {
      contributionNode: node.id,
      contributionBranch: proof.branch,
      contributionConfirmed: proof.head,
    },
  );
  const space = new ContributionWorkspace(task, binding);
  git(root, 'worktree', 'add', '-b', proof.branch, space.path);
  task.worktree = space.path;
  return state;
}

function archiveState(root: string) {
  const { actor, activation, proof, gate } = answeredGate();
  const events: object[] = [
    { plan: { milestones: [node] } },
    { position: { activities: { books: 0 } } },
    { activation },
    { actor, clarification: gate },
    { outcome: { kind: 'blocked', reason: gate.question } },
  ];
  const task = {
    config: { localExploration: {}, storage: root },
    journal: { assertWriter() {}, stagingReceipt: proof.receipt },
    capture: {
      project: { director: actor },
      source: { root, remote: root, revision: proof.authority },
    },
    taskID: proof.execution,
    evidence: [gate.evidence],
    observations: () => events,
    history: () => events,
    note: (e: object) => events.push(e),
  } as unknown as HostTask;
  return { task, proof, gate, events };
}

test('an answered escalation starts a separate isolated trial and exposes observations only to the requester', async (t) => {
  const { task, proof, gate, events } = heldArchive(t);
  const run = () => isolatedTrial(task, new AbortController().signal);
  const assignment = (activity: string) => supplierAssignment(task, [], node, activity, undefined);
  const result = await run();
  assert(result && 'rejectAnswer' in result);
  const { rejectAnswer, ...trial } = result;
  assert.equal(typeof rejectAnswer, 'function');
  assert.deepEqual(trial, {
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
    events.push({ actor: task.capture.project.director, clarification: gate });
  }
});

function archiveBase(root: string) {
  git(root, 'init', '-b', 'central');
  git(root, 'config', 'user.name', 'Archive');
  git(root, 'config', 'user.email', 'archive@example.org');
  return commitArchive(root);
}

function commitArchive(root: string) {
  git(root, 'commit', '--allow-empty', '-m', 'Archive checkpoint');
  return git(root, 'rev-parse', 'HEAD');
}
function unchangedArchive(t: import('node:test').TestContext) {
  const state = heldArchive(t);
  const { task, gate, events, proof } = state;
  const head = proof.head;
  const milestone = { ...node, criteria: [{ id: 'read', description: 'Read existing archive' }] };
  const capture = {
    ...task.capture,
    contracts: [],
    components: {
      library: { activityFlow: { verification: { after: 'review', regression: 'required' } } },
    },
  };
  Object.assign(task, { capture, config: { ...task.config, capture } });
  events[0] = { plan: { milestones: [milestone] } };
  const source = retainArchiveProof(state);
  const evidenceOnly = { source, base: head, criteria: milestone.criteria };
  gate.answer = JSON.stringify({ ...proof, evidenceOnly });
  return { ...state, milestone, evidenceOnly };
}

test('evidence-only clearance is bound to the original acceptance, recorded proof and exact unchanged tree', async (t) => {
  const { task, gate, milestone, proof, evidenceOnly, events } = unchangedArchive(t);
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
    events.push({ actor: task.capture.project.director, clarification: gate });
  }
  writeFileSync(join(task.worktree!, 'behavior.ts'), 'export const changed=true');
  assert(needsPrediction());
});

function retainArchiveProof({ task, proof, events }: ReturnType<typeof heldArchive>) {
  const { head } = proof;
  const source = 'archive-proof';
  task.evidence.push(source);
  events.splice(
    4,
    0,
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
  const { task, gate, milestone, proof, events } = unchangedArchive(t);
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
  const { task, events } = heldArchive(t);
  events.splice(1, 1);
  const trial = await isolatedTrial(task, t.signal);
  assert(trial && 'answer' in trial);
});

test('an interrupted checked edit after answer admission does not restart the trial', async (t) => {
  const { task, events, proof } = heldArchive(t);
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
  const { task, events } = heldArchive(t);
  events.splice(3, 1);
  const root = task.worktree!;
  const file = join(root, 'dirty.txt');
  git(root, 'config', 'status.showUntrackedFiles', 'no');
  writeFileSync(file, 'dirty');
  const run = () => isolatedTrial(task, t.signal);
  await assert.rejects(run());
  git(root, 'add', 'dirty.txt');
  await assert.rejects(run());
  assert(!events.some((e) => 'operatorObservation' in e));
  git(root, 'restore', '--staged', 'dirty.txt');
  rmSync(file);
  await run();
  commitArchive(root);
  await assert.rejects(isolatedTrial(task, t.signal));
});

test('a committed local rewind retires a frozen disposition and restores prediction', async (t) => {
  const { task, gate, milestone, events } = unchangedArchive(t);
  await isolatedTrial(task, t.signal);
  events.push(trialRecord(gate.evidence));
  const repair = { milestone: node.id, activity: 'design' };
  events.push({ position: {}, repair: { ...repair, milestone: 'foreign' } });
  assert(!missingPrediction(task, milestone, 'implementation'));
  events.push({ position: {}, repair });
  assert(missingPrediction(task, milestone, 'implementation'));
});

test('a predecessor clock requires its exact recovered acknowledgement for a later observation', async (t) => {
  const { task, events, gate, milestone, proof } = unchangedArchive(t);
  events.push(trialRecord(gate.evidence));
  await isolatedTrial(task, t.signal);
  const pending = () => missingPrediction(task, milestone, 'implementation');
  assert(pending());
  const answer = { activation: proof.activation, ordinal: proof.ordinal, evidence: gate.evidence };
  events.push({ recoveredAnswer: { ...answer, ordinal: 2 } });
  assert(pending());
  events.push({ recoveredAnswer: answer });
  assert(!pending());
  assert.match(
    JSON.stringify(supplierAssignment(task, [], milestone, 'review', undefined)),
    /Evidence only/,
  );
});

test('a confirmed dependency advances the eligible checkpoint beyond an earlier edit', async (t) => {
  const { events, gate, proof, task } = heldArchive(t);
  const root = task.worktree!;
  commitArchive(root);
  const head = git(root, 'rev-parse', 'HEAD');
  const contributionBranch = proof.branch;
  const before = events.findIndex((e) => 'activation' in e);
  events.splice(before, 0, {
    contributionBranch,
    contributionCheckpoint: { head, parent: proof.head },
  });
  const run = () => isolatedTrial(task, t.signal);
  await assert.rejects(run());
  gate.answer = JSON.stringify({ ...proof, head });
  await assert.rejects(run());
  events.splice(before + 1, 0, { contributionBranch, dependencyApplied: head });
  events.push({ actor: task.capture.project.director, clarification: gate });
  assert(await run());
});

test('recovery can skip inapplicable steps but cannot jump past required work', async (t) => {
  const { task, proof, gate, events } = heldArchive(t);
  const first = { activity: 'documentation', checklist: [], inapplicable: 'Existing contract' };
  events[0] = { plan: { milestones: [{ ...node, steps: [first, ...node.steps] }] } };
  proof.activation.index = 1;
  gate.answer = JSON.stringify(proof);
  const run = () => isolatedTrial(task, t.signal);
  assert(await run());
  first.inapplicable = '';
  await assert.rejects(run(), /Stale escalation/);
});

function stageDocument(root: string, variant: string) {
  const path =
    variant === 'code' ? 'behavior.ts' : variant === 'template' ? 'template.md' : 'guide.md';
  writeFileSync(join(root, path), 'recorded');
  if (variant === 'mode') chmodSync(join(root, path), 0o755);
  git(root, 'add', path);
  return path;
}

function documented(t: import('node:test').TestContext, variant: string) {
  const state = unchangedArchive(t);
  const { task, events, proof, gate, evidenceOnly } = state;
  const root = task.worktree!;
  const path = stageDocument(root, variant);
  const parent = proof.head;
  const head = commitArchive(root);
  proof.head = head;
  const contributionBranch = proof.branch;
  const contributionNode = node.id;
  events[3] = {
    contributionBranch,
    contributionNode,
    contributionConfirmed: head,
    contributionCheckpoint: { parent, head },
  };
  const original = events[4] as { operatorObservation: { head: string } };
  original.operatorObservation.head = head;
  const edits =
    variant === 'missing'
      ? []
      : [{ path, after: digest(variant === 'digest' ? 'different' : 'recorded') }];
  events.splice(3, 0, { contributionNode, activity: 'documentation', owner: node.owner, edits });
  const nonBehavioralDocuments = [variant === 'template' ? 'guide.md' : path];
  gate.answer = JSON.stringify({
    ...proof,
    evidenceOnly: { ...evidenceOnly, nonBehavioralDocuments },
  });
  return state;
}

test('only checked documentation can precede a freeze and a clean changed commit invalidates it', async (t) => {
  for (const variant of ['code', 'mode', 'digest', 'missing']) {
    const { task, milestone } = documented(t, variant);
    await assert.rejects(isolatedTrial(task, t.signal), /unchanged behavior/);
    assert(missingPrediction(task, milestone, 'implementation'));
  }
  const { task, gate, events, milestone } = documented(t, 'permitted');
  await isolatedTrial(task, t.signal);
  events.push(trialRecord(gate.evidence));
  assert(!missingPrediction(task, milestone, 'implementation'));
  commitArchive(task.worktree!);
  assert(missingPrediction(task, milestone, 'implementation'));
});

test('a removed contribution is reattached to its exact recorded branch before admission', async (t) => {
  const { task, proof } = heldArchive(t);
  const path = task.worktree!;
  git(task.capture.source.root, 'worktree', 'remove', path);
  const trial = await isolatedTrial(task, t.signal);
  assert.equal(trial?.startedAt, proof.trialStartedAt);
  assert.equal(git(path, 'rev-parse', 'HEAD'), proof.head);
  assert.equal(git(path, 'branch', '--show-current'), proof.branch);
});

test('a timestamp on its own cannot authorize a new attempt', async (t) => {
  const { task, proof, gate, events } = heldArchive(t);
  git(task.capture.source.root, 'worktree', 'remove', task.worktree!);
  gate.answer = JSON.stringify({ ...proof, startNewAttempt: undefined });
  await assert.rejects(isolatedTrial(task, t.signal), /separate isolated attempt/);
  assert(!existsSync(task.worktree!));
  assert(!events.some((e) => 'operatorObservation' in e));
});

test('a Markdown template outside the approved documentation manifest cannot earn a waiver', async (t) => {
  const { task, milestone } = documented(t, 'template');
  await assert.rejects(isolatedTrial(task, t.signal), /unchanged behavior/);
  const records = task.observations<import('../../src/evidence-only.js').RecordEntry>();
  assert(!records.some((e) => e.operatorObservation?.evidenceOnly));
  assert(missingPrediction(task, milestone, 'implementation'));
});

test('ordinary Workflow feedback cannot authorize isolated recovery', async (t) => {
  const { task, gate, events } = heldArchive(t);
  events.splice(
    -2,
    1,
    { escalationQuestion: { gate: { scope: gate.scope, question: gate.question } } },
    { feedback: { kind: 'answer', question: gate.question, answer: gate.answer, evidence: [] } },
  );
  assert.equal(await isolatedTrial(task, t.signal), undefined);
  assert(!events.some((e) => 'operatorObservation' in e));
});

test('an interrupted pre-admission check retains the stopped question and original launch time', async (t) => {
  const { task, events, proof } = heldArchive(t);
  const path = join(task.worktree!, 'unrecorded');
  const run = () => isolatedTrial(task, t.signal);
  writeFileSync(path, 'not authorized');
  await assert.rejects(run());
  events.push({ outcome: { kind: 'failed', reason: 'Checkout validation failed' } });
  rmSync(path);
  assert.equal((await run())?.startedAt, proof.trialStartedAt);
});

test('a missing directory with stale registration can recover only at its recorded head', async (t) => {
  const { task, proof } = heldArchive(t);
  const path = task.worktree!;
  rmSync(path, { recursive: true });
  const root = task.capture.source.root;
  const other = commitArchive(root);
  const ref = 'refs/heads/' + proof.branch;
  git(root, 'update-ref', ref, other, proof.head);
  await assert.rejects(isolatedTrial(task, t.signal));
  git(root, 'update-ref', ref, proof.head, other);
  assert(await isolatedTrial(task, t.signal));
  assert.equal(git(path, 'rev-parse', 'HEAD'), proof.head);
});

test('a replacement tree cannot stand in for the recorded contribution', async (t) => {
  const { task, proof } = heldArchive(t);
  const root = task.worktree!;
  writeFileSync(join(root, 'foreign'), 'different tree');
  git(root, 'add', 'foreign');
  const replacement = commitArchive(root);
  git(root, 'update-ref', 'refs/heads/' + proof.branch, proof.head, replacement);
  git(root, 'replace', proof.head, replacement);
  assert.equal(git(root, 'branch', '--show-current'), proof.branch);
  await assert.rejects(isolatedTrial(task, t.signal), /changed/i);
  git(root, 'restore', '--source=HEAD', '--staged', '--worktree', '--', '.');
  assert(await isolatedTrial(task, t.signal));
});
