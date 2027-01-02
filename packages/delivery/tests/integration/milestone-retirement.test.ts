import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import {
  editFingerprint,
  openContribution,
  saveCheckpoint,
  type ContributionWorkspace,
} from '../../../execution/src/index.js';
import { retireContributions } from '../../../execution/src/milestone-workspace.js';
import { integrateContribution } from '../../src/index.js';

export const suite = { owner: 'delivery', level: 'integration', tags: ['regression'] } as const;

async function edit(space: ContributionWorkspace, path: string, content: string) {
  return space.run(async () => {
    const owner = space.binding.owner;
    const expected = editFingerprint(space.path, space.task.capture, owner, path);
    space.task.edits(owner, 'implementation', [{ path, expected, content }]);
    return saveCheckpoint(space.task)!.head;
  });
}

test('confirmed milestone integration retires its branch idempotently and records merged', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const headA = await edit(a, 'checked.txt', 'checked-a');
  const passing = async () => {};
  const first = await integrateContribution(a, headA, passing, t.signal);
  assert(first.kind === 'integrated');
  retireContributions(task);
  assert.equal(
    project.git(project.root, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + a.branch),
    '',
  );
  assert.equal(existsSync(a.path), false);
  retireContributions(task);
  assert.equal(
    project.git(project.root, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + a.branch),
    '',
  );
  task.finish({ kind: 'merged', commit: first.head, evidence: [] });
  assertClosure(task, first.head);
});

function assertClosure(task: RecoveredProject['task'], checkpoint: string) {
  const outcomes = task.journal
    .events()
    .flatMap((event) =>
      event && typeof event === 'object' && 'outcome' in event
        ? [(event as { outcome?: { kind?: string; commit?: string } }).outcome]
        : [],
    );
  assert.equal(outcomes.at(-1)?.kind, 'merged');
  assert.equal(outcomes.at(-1)?.commit, checkpoint);
  const closure = task
    .observations<{
      closure?: {
        checkpoint?: string;
        metrics?: {
          report?: { elapsedMs?: number | null; usage?: unknown; cost?: unknown } | null;
        } | null;
      };
    }>()
    .findLast((event) => event.closure)?.closure;
  assert.equal(closure?.checkpoint, checkpoint);
  assert.ok(closure?.metrics?.report);
  assert.notEqual(closure.metrics.report.usage, undefined);
  assert.notEqual(closure.metrics.report.cost, undefined);
}

test('guarded integration failure preserves the candidate and unconfirmed branch', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const b = openContribution(task, { id: 'B', owner: 'work' });
  const headA = await edit(a, 'checked.txt', 'checked-a');
  const headB = await edit(b, 'baseline.txt', 'record-b');
  const passing = async () => {};
  const first = await integrateContribution(a, headA, passing, t.signal);
  assert(first.kind === 'integrated');
  assert.throws(() => retireContributions(task), /Unconfirmed milestone integration: B/);
  assert.equal(
    project.git(project.root, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + b.branch),
    headB,
  );
  assert.equal(existsSync(b.path), true);
  assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD'), first.head);
});
