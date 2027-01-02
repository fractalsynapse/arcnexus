import assert from 'node:assert/strict';
import test from 'node:test';
import { milestoneState, runActivities } from '../../src/platform/run-activities.js';
import { runActivityEntries } from '../../src/platform/run-activity-entries.js';
import { projectTimeline } from '../../src/platform/timeline-groups.js';
import type { TimelineFrame } from '../../src/platform/timeline-stream.js';

export const suite = { owner: 'web-app', level: 'unit', tags: ['timeline'] } as const;

test('historical and current verification remains in chronological Audit and outside agent activity', () => {
  const scope = { owner: 'team', activity: 'testing' };
  const check = { id: 'owner-tests', status: 0 };
  const frames = journal([
    start('team', 'testing', 'first', 'first-owner-work'),
    { check, scope, activityVerification: { mode: 'completion', milestone: 'first-owner-work' } },
    checkpoint('first-owner-work'),
    start('team', 'testing', 'second', 'second-owner-work'),
    { check, scope, reusedFrom: '/fixture/original.log' },
    { stagingCheck: { observation: { check: { id: 'staging-tests', status: 1 } } } },
  ]);
  const { view, rows } = projectActivities(frames);
  assert.equal(rows.length, 2);
  assert(rows.every(({ entries }) => entries.length === 0));
  assert.deepEqual(
    view.entries
      .filter(({ verification }) => verification)
      .map(({ key, actor, operations }) => [key, actor?.component, operations[0]?.label]),
    [
      ['2', 'team', 'owner-tests'],
      ['5', 'team', 'owner-tests'],
      ['6', undefined, 'staging-tests'],
    ],
  );
  assert.deepEqual(view.frames, frames);
});

test('Audit displays a cached check once when its exact result is already visible', () => {
  const scope = { owner: 'team', activity: 'implementation', expected: 'pass' };
  const check = { id: 'owner-tests', status: 0, log: '/fixture/check.log' };
  const frames = journal([
    { check, scope },
    { check, scope, reusedFrom: check.log },
    { check, scope: { ...scope, activity: 'testing' }, reusedFrom: check.log },
    { check: { ...check, log: '/fixture/changed.log' }, scope },
    {
      check,
      scope,
      activityVerification: { milestone: 'next', mode: 'completion' },
      reusedFrom: check.log,
    },
    {
      check,
      scope,
      activityVerification: { milestone: 'another', mode: 'completion' },
      reusedFrom: check.log,
    },
  ]);
  const { view } = projectActivities(frames);
  assert.deepEqual(
    view.entries.map(({ key }) => key),
    ['1', '3', '4', '5', '6'],
  );
  assert.equal(view.entries.at(-1)?.operations[0]?.milestone, 'another');
  assert.deepEqual(view.frames, frames);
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
  assert.deepEqual(
    rows.flatMap(({ entries }) =>
      entries.flatMap(({ operations }) => operations.map(({ label }) => label)),
    ),
    ['owner-tests'],
  );
  assert.deepEqual(
    view.entries.filter(({ verification }) => verification).map(({ key }) => key),
    ['3'],
  );
  assert.deepEqual(view.frames, frames);
});

function checkpoint(milestone: string) {
  return {
    activation: { owner: 'team', step: 'testing', milestone, outcome: { kind: 'completed' } },
  };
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

test('a retained checkpoint preserves the newer milestone row', () => {
  const { rows } = projectActivities(
    journal([start('team', 'testing', 'correction', 'new'), checkpoint('new'), checkpoint('old')]),
  );
  assert.deepEqual(
    rows.map((row) => row.milestone),
    ['new', 'old'],
  );
});

test('a reused proof after an intervening failure remains visible', () => {
  const check = { id: 'verify', log: 'original', status: 0 };
  const { view } = projectActivities(
    journal([
      { check },
      { check: { ...check, status: 1, log: 'failed' } },
      { check, reusedFrom: check.log },
    ]),
  );
  assert.equal(view.entries.length, 3);
});

test('an active receipt waiting for private verification has no human approval gate', async () => {
  const { commandStatus, waitingGate } = await import('../../src/platform/command-status.js');
  const receipt = {
    id: crypto.randomUUID(),
    request: { command: 'task_run' as const },
    state: 'running' as const,
    execution: 'test',
    gate: null,
    outcome: null,
    revision: 'test',
    pendingCheck: {
      owner: 'platform',
      activity: 'implementation',
      command: 'npm test',
      provider: 'linux',
    },
  };
  assert.equal(commandStatus(receipt, false), 'Waiting');
  assert.equal(waitingGate(receipt), undefined);
  assert.equal(commandStatus({ ...receipt, pendingCheck: null }, false), 'Active');
});
