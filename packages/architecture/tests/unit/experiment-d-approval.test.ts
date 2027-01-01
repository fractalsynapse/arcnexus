import assert from 'node:assert/strict';
import test from 'node:test';
import { validateExperimentDApproval } from '../../src/catalog.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const valid = {
  paths: ['.arc/architecture/contracts/a.md'],
  baseline: '58d1237a3121a082023b6b14f831bc4dba73d356',
  digests: { '.arc/architecture/contracts/a.md': 'a'.repeat(64) },
  architect: 'architect-1',
  approval: 'issue-880',
};

test('accepts a complete pre-approval record', () => {
  assert.doesNotThrow(() => validateExperimentDApproval(valid));
});
test('rejects missing baseline, digest and approval identity', () => {
  assert.throws(() => validateExperimentDApproval({ ...valid, baseline: '' }), /baseline/);
  assert.throws(() => validateExperimentDApproval({ ...valid, digests: {} }), /digests/);
  assert.throws(
    () => validateExperimentDApproval({ ...valid, approval: ' ' }),
    /approval reference/,
  );
});
