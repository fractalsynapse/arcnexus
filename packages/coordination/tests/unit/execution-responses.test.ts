import assert from 'node:assert/strict';
import test from 'node:test';
import { collectExecutionResponses, nativeMessageKey } from '../../src/execution-responses.js';
import { collectExecutionOutcomes } from '../../src/execution-outcomes.js';
import { evidenceReference } from '../../src/outcome-fields.js';
import { selectOutcomeFile } from '../../src/outcome-file-selection.js';
import type { JournalEvent } from '../../src/journal-types.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['regression'] } as const;

test('final responses use message chronology and exclude intermediate or failed output', () => {
  const source = executionEvents();
  const results = collectExecutionResponses(source);
  assert.deepEqual(
    results.map(({ sequence, message }) => [sequence, message]),
    [
      ['3', 'Checks passed'],
      ['5', 'Accepted'],
    ],
  );
  assert.deepEqual(results[0]?.actor, {
    component: 'execution',
    activity: 'testing',
    role: 'steward',
  });
  assert.equal(results[0]?.key, nativeMessageKey(source[2]!, 'a', 'final'));
});

function executionEvents() {
  return [
    {
      nativeStarted: {
        activation: 'a',
        component: 'execution',
        activity: 'testing',
        role: 'steward',
      },
    },
    message('a', 'progress', 'Working'),
    message('a', 'final', 'Checks passed'),
    { nativeStarted: { activation: 'b', component: 'reviewer', activity: 'assessment' } },
    message('b', 'final', 'Accepted'),
    { nativeFinished: { activation: 'b' } },
    { nativeFinished: { activation: 'a' } },
    message('c', 'final', 'Failed'),
    { nativeFinished: { activation: 'c', failure: 'Interrupted' } },
  ].map((observation, index) => ({
    run: 1,
    sequence: String(index + 1),
    timestamp: null,
    observation,
  }));
}

function message(activation: string, id: string, text: string) {
  return {
    nativeEvent: {
      activation,
      event: { type: 'item.completed', item: { id, text, type: 'agent_message' } },
    },
  };
}

test('activity outcomes pair completed replies with scoped receipts and skip interruptions', () => {
  const results = collectExecutionOutcomes(stewardObservations());
  assert.deepEqual(
    results.map(({ result }) => result),
    [
      {
        summary: 'Added coverage.',
        filesChanged: [
          'packages/execution/tests/regression.test.ts',
          'packages/execution/tests/retained.test.ts',
        ],
        checks: [{ check: 'owner-tests', result: 'Failed as expected', detail: undefined }],
      },
    ],
  );
});

test('response file comparisons stop at the completed activity', () => {
  const path = 'packages/execution/tests/regression.test.ts';
  const events = stewardObservations();
  const selected = selectOutcomeFile(events, '3', path, events);
  assert.equal(selected?.baseline, 'before-activity');
  assert.equal(selected?.revision, 'after-activity');
});

function stewardObservations() {
  return journal([
    started('a', 'execution', 'testing'),
    { editReceipt: { path: 'packages/execution/tests/regression.test.ts' } },
    message('a', 'final', '{"kind":"completed","summary":"Added coverage."}'),
    { nativeFinished: { activation: 'a' } },
    { check: { id: 'irrelevant', status: 0 } },
    {
      owner: 'execution',
      activity: 'testing',
      edits: [{ path: 'packages/execution/tests/retained.test.ts' }],
    },
    {
      check: { id: 'owner-tests', status: 1 },
      scope: { owner: 'execution', activity: 'testing', expected: 'fail' },
    },
    { checkpoint: { parent: 'before-activity', head: 'after-activity' } },
    { activation: { owner: 'execution', step: 'testing', outcome: { kind: 'completed' } } },
    { checkpoint: { parent: 'after-activity', head: 'later-edit' } },
    started('b', 'execution', 'testing'),
    { projectRequest: { kind: 'question' } },
    message('b', 'question', '{"summary":"Awaiting an answer."}'),
    { nativeFinished: { activation: 'b' } },
    started('c', 'execution', 'implementation'),
    message('c', 'repair', '{"kind":"repair","reason":"Return to testing."}'),
    { nativeFinished: { activation: 'c' } },
  ]);
}

test('a retained reviewer verdict uses the descriptions in the plan for the same task', () => {
  const description = 'Native checks preserve confinement.';
  const criteria = [{ id: 'native-check', description }];
  const [plan] = journal([{ plan: { milestones: [{ owner: 'execution', criteria }] } }]);
  const review = journal([
    started('a', 'reviewer', 'assessment'),
    message('a', 'review', '{"kind":"accepted","candidate":"internal-id"}'),
    { nativeFinished: { activation: 'a' } },
    {
      verdict: {
        kind: 'accepted',
        candidate: 'internal-id',
        criteria: ['native-check'],
        evidence: ['/artifacts/check.log'],
      },
    },
  ]).map((frame) => ({ ...frame, run: 2, sequence: String(Number(frame.sequence) + 1) }));
  const [outcome] = collectExecutionOutcomes([plan!, ...review]);
  assert.deepEqual(outcome?.result, {
    summary: 'Independent review accepted the candidate.',
    criteria: [{ steward: 'execution', criterion: description }],
    evidence: [evidenceReference('/artifacts/check.log')],
  });
  assert.match(outcome!.message, /internal-id/);
});

function journal(observations: readonly unknown[]): JournalEvent[] {
  return observations.map((observation, index) => ({
    observation,
    sequence: String(index + 1),
    run: 1,
    taskID: 'task',
    goalID: 'goal',
    timestamp: null,
  }));
}

function started(activation: string, component: string, activity: string) {
  return { nativeStarted: { activation, component, activity } };
}

test('a finished harness reply enters Outcome only after the workflow records its result', () => {
  const outcomes = collectExecutionOutcomes(
    journal([
      started('a', 'execution', 'research'),
      message('a', 'research', '{"kind":"research-report","summary":"Unsupported result."}'),
      { nativeFinished: { activation: 'a' } },
      { researchResponseRepair: { diagnostic: 'Missing sources' } },
      started('b', 'direction', 'planning'),
      message('b', 'malformed', '{"summary":"Revision not accepted."}'),
      { nativeFinished: { activation: 'b' } },
      started('c', 'commands', 'documentation'),
      message('c', 'draft', '{"purpose":"Incomplete protected draft."}'),
      { nativeFinished: { activation: 'c' } },
      started('d', 'execution', 'research'),
      message('d', 'report', '{"kind":"research-report","summary":"Compared both options."}'),
      { nativeFinished: { activation: 'd' } },
      { researchResult: { component: 'execution' } },
    ]),
  );
  assert.deepEqual(
    outcomes.map(({ result }) => result),
    [{ summary: 'Compared both options.' }],
  );
});
