import assert from 'node:assert/strict';
import type { HostTask } from '../../src/index.js';
export function bindReflection(task: HostTask) {
  const { architecture } = task.capture.components;
  assert.ok(architecture);
  const data = { resources: ['observations', 'assessments'] };
  task.capture = {
    ...task.capture,
    components: {
      ...task.capture.components,
      architecture: {
        ...architecture,
        activities: {
          ...architecture.activities,
          reflection: { ...architecture.activities.review!, data },
        },
        activityFlow: { sequence: [], requested: [], reflection: 'reflection' },
      },
    },
  };
}

export function comparativeProposal(local: string, prior: { execution: string; sequence: string }) {
  return {
    key: 'targeted-retrieval',
    components: ['architecture'],
    boundary: 'architecture/reflection',
    observation: 'History retrieval was repeated',
    improvement: 'Specify direct observation lookup',
    success: 'No repeated retrieval',
    comparison: { scenario: 'Review the previous assessment', signal: 'Retried history queries' },
    observations: [local, prior],
  };
}

/** Native structured output rejects optional JSON properties, including nested proposal fields. */
export function strictReflection(data: Parameters<HostTask['activate']>[2], delegated: boolean) {
  assert.equal(data.readOnly, true);
  const schema = data.outputSchema;
  assert.ok(schema && typeof schema === 'object' && 'properties' in schema);
  assert.ok(schema.properties && typeof schema.properties === 'object');
  assert.equal(Object.hasOwn(schema.properties, 'delegationReviews'), delegated);
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    if ('properties' in value && value.properties && typeof value.properties === 'object') {
      assert.equal('additionalProperties' in value && value.additionalProperties, false);
      assert.deepEqual('required' in value && value.required, Object.keys(value.properties));
    }
    for (const item of Object.values(value)) visit(item);
  }
  visit(schema);
}
