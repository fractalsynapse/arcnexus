import assert from 'node:assert/strict';
import test from 'node:test';
import { Architecture } from '../../src/index.js';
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

test('Architecture capture carries the issue #880 W0 approval from the project manifest', () => {
  const capture = new Architecture().capture(process.cwd());
  const approval = capture.project.experimentDApproval;
  assert.equal(approval?.baseline, '752625b5f36d205604cb30b7b3c9c84d9743fff3');
  assert.equal(approval?.approval, 'issue #880 comment 8258631789');
  assert.equal(approval?.architect, 'Adrian Webb');
  assert.deepEqual(approval?.paths, [
    '.arc/architecture/standards/focused-receipt-scorecard.md',
    '.arc/architecture/scripts/focused-receipt-contract.ts',
  ]);
  assert.deepEqual(approval?.digests, {
    '.arc/architecture/standards/focused-receipt-scorecard.md':
      '00d654e9844c40fc456dbf2901e49e53beb81e7666d01d4440b8571c44cc6139',
    '.arc/architecture/scripts/focused-receipt-contract.ts':
      'b22ea74f3022409dd4323d179435ac5630e27999df0ac7d4719d26d8be3de50b',
  });
  assert.equal(capture.project.scriptAuthorship?.owner, 'architecture');
  assert.deepEqual(capture.project.scriptAuthorship?.paths, [
    '.arc/architecture/scripts/focused-receipt-contract.ts',
  ]);
});
