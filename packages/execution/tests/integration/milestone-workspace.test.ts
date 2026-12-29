import { SupplierTask } from '../../../workflow/tests/fixtures/supplier-task.js';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import {
  editFingerprint,
  openContribution,
  saveCheckpoint,
  type HostTask,
} from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function change(task: HostTask, path: string, content: string) {
  const expected = editFingerprint(task.worktree!, task.capture, 'work', path);
  task.edits('work', 'implementation', [{ path, expected, content }]);
  return saveCheckpoint(task)!.head;
}

test('EX-11 task and sibling checkouts remain independent during overlapping checked edits', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const original = task.worktree!;
  const first = openContribution(task, { id: 'invoice', owner: 'work' });
  const other = openContribution(task, { id: 'summary', owner: 'work' });
  assert.notEqual(first.path, other.path);
  const [a, b] = await Promise.all(
    [first, other].map((space, i) =>
      space.run(async () => {
        await new Promise<void>((done) => setImmediate(done));
        assert.equal(task.worktree, space.path);
        assert.equal(task.branch, space.branch);
        return change(task, 'checked.txt', 'new ' + i);
      }),
    ),
  );
  assert.notEqual(a, b);
  assert.equal(task.worktree, original);
  assert.equal(task.branch, '7-task');
  assert.equal(project.git(original, 'rev-parse', 'HEAD'), project.checkpoint);
  assert.equal(project.git(first.path, 'rev-parse', 'HEAD'), a);
  assert.equal(project.git(other.path, 'rev-parse', 'HEAD'), b);
  assert.equal(readFileSync(join(first.path, 'checked.txt'), 'utf8'), 'new 0');
  const resumed = openContribution(task, { id: 'invoice', owner: 'work' });
  assert.equal(resumed.path, first.path);
  assert.equal(resumed.head(), a);
  assert.throws(() => openContribution(task, { id: 'invoice', owner: 'auditor' }), /owner/i);
});

test('EX-11 missing receipts and a branch outside its checkpoint fail before integration', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'document', owner: 'work' };
  const space = openContribution(task, node);
  await space.run(async () => {
    writeFileSync(join(space.path, 'checked.txt'), 'without receipt');
    assert.throws(() => saveCheckpoint(task), /Unrecorded contents/);
  });
  project.commit(space.path, 'unverified');
  assert.throws(() => openContribution(task, node), /checkpoint/);
  assert.equal(project.git(task.worktree!, 'rev-parse', 'HEAD'), project.checkpoint);
});

test('EX-11 overlapping dispatch cannot borrow a sibling writer or enter an existing lease', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'case', owner: 'work' };
  const workspace = openContribution(task, node);
  const second = openContribution(task, node);
  await workspace.run(async () => {
    await assert.rejects(
      second.run(async () => {}),
      /active/i,
    );
    assert.throws(() => task.edits('auditor', 'implementation', []), /Foreign milestone owner/);
  });
  await second.run(async () => assert.equal(task.worktree, workspace.path));
});

function laterWork(task: HostTask) {
  const nodes = ['earlier', 'later'].map((id) => ({
    id,
    owner: 'work',
    criteria: [{ id, description: id }],
    steps: [],
  }));
  task.record({
    plan: {
      focus: { purpose: 'work', objectives: ['goal'], constraints: ['scope'] },
      milestones: nodes,
    },
  });
  return openContribution(task, nodes[1]!);
}

test('EX-11 checks bind to the scoped milestone even when the same owner has an earlier unfinished sibling', async (t) => {
  const { task } = new RecoveredProject(t);
  const later = laterWork(task);
  await later.run(async () => {
    const check = {
      id: 'check',
      status: 0,
      log: task.store('probe.log', 'ok'),
      command: 'node',
      args: [],
      cwd: later.path,
      durationMs: 0,
    };
    task.note({ check, scope: { owner: 'work', activity: 'implementation', expected: 'pass' } });
  });
  const assigned = task
    .observations<{ obligation?: { assignment: string } }>()
    .findLast((e) => e.obligation);
  assert.equal(assigned?.obligation?.assignment, 'later');
});

for (const required of [true, false])
  test(
    'Workflow holds only for missing declared development services, required=' + required,
    async (t) => {
      const { task } = new RecoveredProject(t, required ? { services: ['ledger'] } : {});
      if (!required) task.config.testStackSocket = join(task.worktree!, 'unused.socket');
      const flow = new SupplierTask('already-complete');
      const work = openContribution(task, { id: 'statement', owner: 'work' });
      flow.delivery.contribution = () => ({
        run: (action) => work.run(action, t.signal),
        integrate: async () => ({ kind: 'integrated', head: work.head() }),
      });
      const result = await flow.run();
      assert.equal(result.kind, required ? 'blocked' : 'merged', JSON.stringify(result));
      if (required) {
        assert('reason' in result);
        assert.match(result.reason, /development service provider/i);
        assert.deepEqual(flow.calls, []);
      }
    },
  );

for (const catalog of [true, false])
  test(
    'moved-staging catalog revalidation skips only protected work, catalog=' + catalog,
    async (t) => {
      const project = new RecoveredProject(t, { check: 'process.exit(1)' });
      const { task } = project;
      t.mock.getter(task.journal, 'parallelPublication', () => true);
      const node = {
        id: 'stage',
        owner: 'work',
        steps: [{ activity: 'implementation', checklist: [] }],
        criteria: [],
        ...(catalog && { catalogPaths: ['.arc/architecture/project.yaml'] }),
      };
      task.record({
        plan: {
          focus: { purpose: 'Assess staging', objectives: [], constraints: [] },
          milestones: [node],
        },
      });
      task.record({ position: { completed: 1, accepted: ['stage'], activities: {} } });
      task.note({ stagingPreparation: { revision: task.capture.source.revision } });
      t.mock.method(task, 'pendingCheck', () => {
        throw Error('ordinary owner gate selected');
      });
      if (catalog) await project.assemble();
      else await assert.rejects(project.assemble(), /ordinary owner gate selected|Recheck work/);
    },
  );

test('EX-11 only an admitted answer freezes checked edits until the next admitted correction', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'catalogue', owner: 'work' };
  const workspace = openContribution(task, node);
  await workspace.run(async () => {
    const observation = {
      milestone: node.id,
      owner: node.owner,
      step: 'implementation',
      authority: task.capture.source.revision,
      head: workspace.head(),
      observations: 'Prior verification',
      evidence: 'frozen',
    };
    task.note({
      operatorObservation: {
        ...observation,
        evidenceOnly: { source: 'source', base: observation.head, criteria: [] },
      },
    });
    change(task, 'checked.txt', 'before admission');
    const trial = { node: node.id, phase: 'trial', evidence: observation.evidence };
    task.note({ milestoneTiming: trial });
    assert.throws(() => change(task, 'checked.txt', 'during freeze'), /read-only/);
    task.note({ operatorObservation: { ...observation, evidence: 'correction' } });
    assert.throws(() => change(task, 'checked.txt', 'pending correction'), /read-only/);
    task.note({ milestoneTiming: { ...trial, evidence: 'correction' } });
    change(task, 'checked.txt', 'after correction');
  });
});
