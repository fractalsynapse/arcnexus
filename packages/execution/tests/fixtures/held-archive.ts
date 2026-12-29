import assert from 'node:assert/strict';
import { digest } from '../../src/edits.js';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../../src/git.js';
import { ContributionWorkspace } from '../../src/milestone-workspace.js';
import type { HostTask } from '../../src/index.js';
import type { Milestone } from '../../../direction/src/index.js';
export const fixture = {
  service: 'archive',
  revision: 'a'.repeat(40),
  entry: '/mount/entry',
  sha256: 'b'.repeat(64),
  lockSha256: 'c'.repeat(64),
};
export const node = {
  id: 'books',
  owner: 'library',
  criteria: [],
  steps: [{ activity: 'design', checklist: [] }],
} as Milestone;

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

export function heldArchive(t: import('node:test').TestContext, executable = false) {
  const root = mkdtempSync(join(tmpdir(), 'archive-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = archiveState(root);
  const { task, proof, gate, events } = state;
  proof.head = archiveBase(root, executable);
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

function archiveBase(root: string, executable: boolean) {
  git(root, 'init', '-b', 'central');
  git(root, 'config', 'user.name', 'Archive');
  git(root, 'config', 'user.email', 'archive@example.org');
  writeFileSync(join(root, 'edition.txt'), 'first');
  git(root, 'add', 'edition.txt');
  if (executable) {
    writeFileSync(join(root, 'guide.md'), '#!/bin/sh\n', { mode: 0o755 });
    git(root, 'add', 'guide.md');
  }
  return commitArchive(root);
}

export function commitArchive(root: string) {
  git(root, 'commit', '--allow-empty', '-m', 'Archive checkpoint');
  return git(root, 'rev-parse', 'HEAD');
}

export function stageDocument(root: string, variant: string) {
  const path =
    variant === 'code' ? 'behavior.ts' : variant === 'template' ? 'template.md' : 'guide.md';
  if (['converted', 'equivalent'].includes(variant)) git(root, 'config', 'core.autocrlf', 'input');
  const text =
    variant === 'converted' ? 'recorded\r\n' : variant === 'equivalent' ? 'recorded\n' : 'recorded';
  writeFileSync(join(root, path), text);
  if (variant === 'demote') chmodSync(join(root, path), 0o644);
  if (variant === 'mode') chmodSync(join(root, path), 0o755);
  git(root, 'add', path);
  const receipt = {
    path,
    after: digest(variant === 'digest' ? 'different' : text),
    ...(variant === 'converted' && { normalized: digest('recorded\n') }),
  };
  return { path, receipt };
}

export function documentWrites(
  events: object[],
  root: string,
  contributionBranch: string,
  variant: string,
  receipt: ReturnType<typeof stageDocument>['receipt'],
) {
  const writer = {
    contributionNode: node.id,
    contributionBranch,
    activity: 'documentation',
    owner: node.owner,
  };
  events.splice(3, 0, { ...writer, edits: variant === 'missing' ? [] : [receipt] });
  if (variant !== 'equivalent') return;
  const later = stageDocument(root, 'converted').receipt;
  assert.equal(git(root, 'status', '--porcelain'), '');
  const edits = [{ ...later, before: receipt.after }];
  events.splice(
    5,
    0,
    { ...writer, authority: fixture.revision, editIntent: edits },
    { ...writer, edits },
  );
}
