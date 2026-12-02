import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import { GitHub, type RenderedRecord } from '../../../collaboration/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import type { Plan } from '../../../direction/src/index.js';
import { HostTask, workRecord } from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;
const remote = 'https://github.com/fixture/handoff.git';
const plan: Plan = {
  focus: {
    purpose: 'Repair the handoff',
    objectives: ['Restore the required check.'],
    constraints: ['Retain the approved result.'],
  },
  milestones: [
    {
      id: 'repair',
      owner: 'worker',
      intent: 'Restore the checked handoff.',
      criteria: [{ id: 'handoff', description: 'Retain the exact checkpoint.' }],
      steps: [],
    },
  ],
};

test('the existing issue receives accepted scope and a material repair once', async (t) => {
  const { task, comments } = setup(t);
  const intake = workRecord(task, 'initial');
  assert.match(intake.text, /pending Direction/);
  task.record({ plan });
  recordRepair(task);
  const signal = new AbortController().signal;
  const result = { kind: 'planned', commit: 'staging', summary: '', evidence: [] } as const;
  await task.documentProgress(result, signal);
  await task.documentProgress(result, signal);
  assertUpdates(comments);
});

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'arcnexus-work-progress-'));
  const capture = { source: { root, remote, revision: 'staging' }, project: {} } as Capture;
  const journal = new Coordination(root).admit(remote, 'Repair the handoff');
  assert('close' in journal);
  const task = new HostTask(
    { capture, common: root, storage: root, executable: '', base: 'staging', fresh: true },
    'Repair the handoff',
    journal,
  );
  t.after(() => {
    task.close();
    rmSync(root, { recursive: true, force: true });
  });
  const comments: RenderedRecord[] = [];
  t.mock.method(GitHub.prototype, 'workComment', async (_issue: string, record: RenderedRecord) => {
    comments.push(record);
  });
  task.issue = '7';
  return { task, comments };
}

function recordRepair(task: HostTask) {
  const evidence = task.store('failure.log', 'Check failed');
  task.record({
    position: { completed: 0, activities: { repair: 0 } },
    repair: {
      milestone: 'repair',
      activity: 'testing',
      reason: 'The handoff check reported a missing result.',
      evidence: [evidence],
    },
  });
}

function assertUpdates(comments: readonly RenderedRecord[]) {
  const assignment = comments.find(({ text }) => text.includes('Assignment accepted'));
  assert(assignment);
  assert.match(assignment.text, /Restore the checked handoff/);
  assert.match(assignment.text, /Retain the exact checkpoint/);
  const repair = comments.find(({ text }) => text.includes('missing result'));
  assert(repair);
  assert.match(repair.text, /worker.*testing/);
  assert.match(repair.text, /failure\.log/);
  assert.equal(comments.length, 2);
}
