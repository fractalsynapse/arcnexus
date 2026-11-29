import assert from 'node:assert/strict';
import test from 'node:test';
import { collectExecutionResponses, nativeMessageKey } from '../../src/execution-responses.js';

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
