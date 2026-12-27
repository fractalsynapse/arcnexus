import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import {
  editFingerprint,
  openContribution,
  saveCheckpoint,
  type ContributionWorkspace,
} from '../../../execution/src/index.js';
import { integrateContribution } from '../../src/index.js';

export const suite = { owner: 'delivery', level: 'integration', tags: ['regression'] } as const;

async function edit(space: ContributionWorkspace, path: string, content: string) {
  return space.run(async () => {
    const expected = editFingerprint(space.path, space.task.capture, 'work', path);
    space.task.edits('work', 'implementation', [{ path, expected, content }]);
    return saveCheckpoint(space.task)!.head;
  });
}

test('DE-16 parallel verified contributions merge both parents and recheck changed inputs', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const b = openContribution(task, { id: 'B', owner: 'work' });
  const headA = await edit(a, 'checked.txt', 'checked-a');
  const headB = await edit(b, 'baseline.txt', 'record-b');
  const seen: string[] = [];
  const passing = async (commit: string) => {
    seen.push(commit);
  };
  const [first, second] = await Promise.all([
    integrateContribution(a, headA, passing, t.signal),
    integrateContribution(b, headB, passing, t.signal),
  ]);
  assert(first.kind === 'integrated' && second.kind === 'integrated');
  assert.equal(second.parent, first.head);
  assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD^2'), headB);
  assert.equal(project.git(task.worktree!, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(task.worktree!, 'checked.txt'), 'utf8'), 'checked-a');
  assert.equal(readFileSync(join(task.worktree!, 'baseline.txt'), 'utf8'), 'record-b');
  assert.deepEqual(seen, [second.head]);
  assert.deepEqual(await integrateContribution(b, headB, passing, t.signal), second);
  assert.deepEqual(seen, [second.head]);
});

test('DE-16 conflict, stale proof and rejected prospective changes leave the central head unchanged', async (t) => {
  const { task } = new RecoveredProject(t);
  const a = openContribution(task, { id: 'A', owner: 'work' });
  const b = openContribution(task, { id: 'B', owner: 'work' });
  const c = openContribution(task, { id: 'C', owner: 'work' });
  const head = await edit(a, 'checked.txt', 'checked-a');
  const conflict = await edit(b, 'checked.txt', 'checked-b');
  const stale = await edit(c, 'baseline.txt', 'stale');
  const final = await edit(c, 'baseline.txt', 'unverified');
  const fail = async () => {
    throw Error('Affected consumer failed');
  };
  const first = await integrateContribution(a, head, fail, t.signal);
  assert(first.kind === 'integrated');
  const result = await integrateContribution(b, conflict, fail, t.signal);
  assert(result.kind === 'conflict' && result.diagnostic.includes('checked.txt'));
  await assert.rejects(integrateContribution(c, stale, fail, t.signal), /changed/);
  await assert.rejects(integrateContribution(c, final, fail, t.signal), /Affected consumer failed/);
  assert.equal(readFileSync(join(task.worktree!, 'checked.txt'), 'utf8'), 'checked-a');
  assert.equal(
    readFileSync(join(task.worktree!, 'baseline.txt'), 'utf8'),
    'Original staging bytes\n',
  );
});

test('DE-16 an interrupted acknowledgement reconciles the exact retained commit once', async (t) => {
  const { task } = new RecoveredProject(t);
  const space = openContribution(task, { id: 'recovery', owner: 'work' });
  const head = await edit(space, 'baseline.txt', 'new baseline');
  const note = task.note.bind(task);
  const loss = t.mock.method(task, 'note', (...args: Parameters<typeof task.note>) => {
    if ('milestoneIntegrated' in args[0]) throw Error('lost acknowledgement');
    return note(...args);
  });
  const submit = () =>
    integrateContribution(space, head, async () => assert.fail('duplicate check'), t.signal);
  await assert.rejects(submit(), /lost acknowledgement/);
  loss.mock.restore();
  const integrated = await submit();
  assert(integrated.kind === 'integrated');
  const events = task.observations<{
    integrationIntent?: { head: string };
    milestoneIntegrated?: unknown;
  }>();
  assert.deepEqual(
    events.flatMap((e) => (e.integrationIntent ? [e.integrationIntent.head] : [])),
    [integrated.head],
  );
  assert.equal(events.filter((e) => e.milestoneIntegrated).length, 1);
});

test('DE-16 an intervening commit invalidates a prospective recheck before CAS', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const a = openContribution(task, { id: 'first', owner: 'work' });
  const b = openContribution(task, { id: 'second', owner: 'work' });
  const initial = await edit(a, 'checked.txt', 'a');
  const second = await edit(b, 'baseline.txt', 'b');
  const pass = async () => {};
  await integrateContribution(a, initial, pass, t.signal);
  const c = openContribution(task, { id: 'third', owner: 'work' });
  const last = await edit(c, 'checked.txt', 'c');
  const inspected: string[] = [];
  const merged = await integrateContribution(
    b,
    second,
    async (commit) => {
      inspected.push(project.git(task.worktree!, 'show', commit + ':checked.txt'));
      if (inspected.length === 1) await integrateContribution(c, last, pass, t.signal);
    },
    t.signal,
  );
  assert.equal(merged.kind, 'integrated');
  assert.deepEqual(inspected, ['a', 'c']);
});
