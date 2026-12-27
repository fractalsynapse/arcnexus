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
