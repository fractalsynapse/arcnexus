import assert from 'node:assert/strict';
import test from 'node:test';
import { Architecture } from '../../src/index.js';
import { validateIsolatedDeploymentApproval } from '../../src/catalog.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const valid = {
  architect: 'architect-1',
  approval: 'isolated trial approval',
  deployment:
    'a'.repeat(8) +
    '-' +
    'b'.repeat(4) +
    '-' +
    'c'.repeat(4) +
    '-' +
    'd'.repeat(4) +
    '-' +
    'e'.repeat(12),
  baseline: '58d1237a3121a082023b6b14f831bc4dba73d356',
  engineeringDelivery: {
    execution: 'f'.repeat(64),
    candidate: '1'.repeat(40),
  },
};

test('accepts a complete isolated deployment approval record', () => {
  assert.doesNotThrow(() => validateIsolatedDeploymentApproval(valid));
});

test('rejects missing or malformed isolated deployment approval fields', () => {
  assert.throws(
    () => validateIsolatedDeploymentApproval({ ...valid, approval: ' ' }),
    /approval reference/,
  );
  assert.throws(
    () => validateIsolatedDeploymentApproval({ ...valid, deployment: 'not-a-uuid' }),
    /deployment identity/,
  );
  assert.throws(
    () => validateIsolatedDeploymentApproval({ ...valid, baseline: '' }),
    /baseline revision/,
  );
  assert.throws(
    () =>
      validateIsolatedDeploymentApproval({
        ...valid,
        engineeringDelivery: { ...valid.engineeringDelivery, execution: 'short' },
      }),
    /engineering delivery execution/,
  );
});

test('Architecture capture carries the recorded isolated deployment approval', () => {
  const approval = new Architecture().capture(process.cwd()).project.isolatedDeploymentApproval;
  assert.equal(approval?.architect, 'Adrian Webb');
  assert.equal(approval?.deployment, 'af496de4-ea79-4810-93f3-e22b8f8b9eb7');
  assert.equal(approval?.baseline, 'd991ab0dab4f482f2b5f4e27692708f5cf526f34');
  assert.deepEqual(approval?.engineeringDelivery, {
    execution: 'c92dfb76f905633383c85f4d3db29e210ed34005e11c8a881f35ef24ba6b347c',
    candidate: '19c56c4a5fa5e2b9d5c09b102a4c0eda710ad0ff',
  });
});
