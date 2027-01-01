import assert from 'node:assert/strict';
import test from 'node:test';
import { assertExperimentDSubmission } from '../../src/hosted-data.js';

export const suite = { owner: 'commands', level: 'unit', tags: ['regression'] } as const;

const binding = {
  experimentDApproval: { paths: ['.arc/architecture/contracts/approved.md'] },
  scriptAuthorship: { owner: 'architecture', paths: ['.arc/architecture/scripts/check.sh'] },
};
const goal = (path: string) => ({ command: 'task_run' as const, goal: `Edit ${path} only.` });

test('refuses an out-of-scope contract edit', () => {
  assert.throws(
    () => assertExperimentDSubmission(binding, goal('.arc/architecture/contracts/other.md')),
    /outside pre-approved scope/,
  );
});
test('refuses a non-Architecture verification-script edit', () => {
  assert.throws(
    () =>
      assertExperimentDSubmission(
        { ...binding, scriptAuthorship: { owner: 'architecture', paths: [] } },
        goal('.arc/architecture/scripts/check.sh'),
      ),
    /authored by Architecture/,
  );
});
test('accepts a pre-approved contract and Architecture-authored script', () => {
  assert.doesNotThrow(() =>
    assertExperimentDSubmission(
      binding,
      goal('.arc/architecture/contracts/approved.md .arc/architecture/scripts/check.sh'),
    ),
  );
});
