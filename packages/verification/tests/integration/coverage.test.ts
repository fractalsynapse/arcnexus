import assert from 'node:assert/strict';
import test from 'node:test';
import * as verification from '../../src/index.js';

export const suite = { owner: 'verification', level: 'integration', tags: ['regression'] } as const;

test('shared evidence cannot replace a separate acceptance obligation', () => {
  const required = ['identity', 'changed-inputs'];
  const validate = (criteria: string[]) => verification.validateCoverage(required, criteria);
  validate(required.toReversed());
  for (const invalid of [['identity'], [...required, 'identity'], ['identity', 'other'], []]) {
    assert.throws(() => validate(invalid), /complete acceptance/);
  }
});
