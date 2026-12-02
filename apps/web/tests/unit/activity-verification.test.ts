import assert from 'node:assert/strict';
import test from 'node:test';
import { milestoneState, runActivities } from '../../src/platform/run-activities.js';
import { runActivityEntries } from '../../src/platform/run-activity-entries.js';
import { projectTimeline } from '../../src/platform/timeline-groups.js';
import type { TimelineFrame } from '../../src/platform/timeline-stream.js';

export const suite = { owner: 'web-app', level: 'unit', tags: ['timeline'] } as const;

test('a scoped check revalidation belongs to the original activity, without losing raw evidence', () => {
  const frames = journal([
    start('team', 'testing', 'team-testing'),
    { nativeFinished: { activation: 'team-testing' } },
    start('execution', 'implementation', 'execution-implementation'),
    { check: { id: 'owner-tests', status: 0 }, scope: { owner: 'team', activity: 'testing' } },
    {
      check: { id: 'owner-tests', status: 0 },
      scope: { owner: 'team', activity: 'testing' },
      reusedFrom: '/fixture/original.log',
    },
  ]);
  const { view, rows } = projectActivities(frames);
  const original = rows.find((row) => row.actor?.component === 'team')!;
  assert.deepEqual(
    original.entries.flatMap(({ operations }) => operations).map(({ sequence }) => sequence),
    ['4', '5'],
  );
  assert.deepEqual(view.frames, frames);
});

test('milestone proof disambiguates revalidation and independent checks retain their positions', () => {
  const scope = { owner: 'team', activity: 'testing' };
  const check = { id: 'owner-tests', status: 0 };
  const frames = journal([
    start('team', 'testing', 'first', 'first-owner-work'),
    start('team', 'testing', 'second', 'second-owner-work'),
    {
      check,
      scope,
      activityVerification: { mode: 'revalidation', milestone: 'first-owner-work' },
    },
    { nativeFinished: { activation: 'second' } },
    checkpoint('second-owner-work'),
    { check, scope },
    { stagingCheck: { observation: { check: { id: 'staging-tests', status: 1 } } } },
  ]);
  const { rows } = projectActivities(frames);
  assert.deepEqual(rows.map(verificationPosition), [
    ['1', 'first-owner-work', undefined, ['owner-tests']],
    ['2', 'second-owner-work', undefined, []],
    ['6', undefined, true, ['owner-tests']],
    ['7', undefined, true, ['staging-tests']],
  ]);
});

test('consecutive standalone checks share one card without crossing a visible message or purpose', () => {
  const scope = { owner: 'team', activity: 'testing' };
  const reused = {
    check: { id: 'owner-tests', status: 0 },
    scope,
    reusedFrom: '/fixture/original.log',
  };
  const frames = journal([
    start('team', 'testing', 'first', 'first-owner-work'),
    start('team', 'testing', 'second', 'second-owner-work'),
    checkpoint('second-owner-work'),
    reused,
    { artifact: '/fixture/check.log' },
    { check: { id: 'owner-build', status: 1 }, scope },
    activityMessage('The retained activity still needs work.'),
    reused,
    { check: { id: 'owner-lint', status: 0 } },
    { stagingCheck: { observation: { check: { id: 'owner-lint', status: 0 } } } },
  ]);
  const { view, rows } = projectActivities(frames);
  assert.deepEqual(rows.filter(({ verification }) => verification).map(verificationPosition), [
    ['4', undefined, true, ['owner-tests', 'owner-build']],
    ['8', undefined, true, ['owner-tests']],
    ['9', undefined, true, ['owner-lint']],
    ['10', undefined, true, ['owner-lint']],
  ]);
  assert.deepEqual(view.frames, frames);
});

test('a legacy reuse can identify an earlier attempt by the exact recorded log', () => {
  const scope = { owner: 'team', activity: 'testing' };
  const check = { id: 'owner-tests', status: 0, log: '/fixture/original.log' };
  const frames = journal([
    start('team', 'testing', 'first', 'team-work'),
    { check, scope },
    checkpoint('team-work'),
    start('team', 'testing', 'second', 'team-work'),
    checkpoint('team-work'),
    { check, scope, reusedFrom: check.log },
  ]);
  const { rows } = projectActivities(frames);
  assert.deepEqual(rows.map(verificationPosition), [
    ['1', 'team-work', undefined, ['owner-tests', 'owner-tests']],
    ['4', 'team-work', undefined, []],
  ]);
});

test('a steward model return stays active until the Workflow checkpoint', () => {
  const { nativeStarted } = start('team', 'testing', 'testing', 'team-work');
  const ordered = { nativeStarted: { ...nativeStarted, orderedActivity: true } };
  const records = [
    ordered,
    { nativeFinished: { activation: 'testing', durationMs: 100 } },
    start('team', 'research', 'research', 'team-work'),
    { nativeFinished: { activation: 'research' } },
  ];
  const pending = projectActivities(journal(records)).rows;
  assert.deepEqual(
    pending.map(({ state }) => state),
    ['Running', 'Finished'],
  );
  assert.equal(pending[0]?.durationMs, 100);
  assert.equal(milestoneState(pending), 'Running');
  const failure = { nativeFinished: { activation: 'testing', failure: 'Exhausted' } };
  const failed = projectActivities(journal([ordered, failure])).rows;
  assert.equal(failed[0]?.state, 'Failed');
  const accepted = projectActivities(journal([...records, checkpoint('team-work')])).rows;
  assert.deepEqual(
    accepted.map(({ state }) => state),
    ['Passed', 'Finished'],
  );
});

test('a check invoked by a recorded tool does not also appear as Host verification', () => {
  const check = { id: 'owner-tests', status: 0 };
  const frames = journal([
    { operation: { name: 'owner-tests', phase: 'completed' } },
    { check, checkOrigin: 'tool' },
    { check: { id: 'candidate-tests', status: 0 } },
  ]);
  const { view, rows } = projectActivities(frames);
  assert.deepEqual(rows.map(verificationPosition), [
    ['1', undefined, undefined, ['owner-tests']],
    ['3', undefined, true, ['candidate-tests']],
  ]);
  assert.deepEqual(view.frames, frames);
});

function activityMessage(message: string) {
  return { message, actor: { component: 'team', activity: 'testing' } };
}

function checkpoint(milestone: string) {
  return {
    activation: { owner: 'team', step: 'testing', milestone, outcome: { kind: 'completed' } },
  };
}

function verificationPosition({
  id,
  milestone,
  verification,
  entries,
}: ReturnType<typeof runActivities>[number]) {
  return [
    id,
    milestone,
    verification,
    entries.flatMap(({ operations }) => operations.map(({ label }) => label)),
  ];
}

function projectActivities(frames: readonly TimelineFrame[]) {
  const view = projectTimeline(frames, 'task');
  return { view, rows: runActivities(view.frames, runActivityEntries(view.frames, view.entries)) };
}

function start(component: string, activity: string, activation: string, milestone?: string) {
  return { nativeStarted: { component, activity, activation, milestone } };
}

function journal(records: readonly unknown[]): TimelineFrame[] {
  return records.map((observation, index) => ({
    observation,
    sequence: String(index + 1),
    taskID: 'task',
    run: 1,
    timestamp: null,
  }));
}
