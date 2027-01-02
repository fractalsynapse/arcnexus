import assert from 'node:assert/strict';
import test from 'node:test';
import { assertExperimentDScope } from '../../src/experiment-d.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

const base = {
  approvedContracts: ['.arc/architecture/contracts/approved.md'],
  scriptAuthors: { '.arc/architecture/scripts/check.sh': 'architecture' },
  architectureOwner: 'architecture',
};

test('rejects out-of-scope contract and architecture edits', () => {
  assert.throws(
    () =>
      assertExperimentDScope({ ...base, changedPaths: ['.arc/architecture/contracts/other.md'] }),
    /outside pre-approved scope/,
  );
});

test('rejects verification scripts authored outside Architecture', () => {
  assert.throws(
    () =>
      assertExperimentDScope({
        ...base,
        changedPaths: ['.arc/architecture/scripts/check.sh'],
        scriptAuthors: { '.arc/architecture/scripts/check.sh': 'workflow' },
      }),
    /authored by Architecture/,
  );
});

test('accepts pre-approved contract and Architecture-owned script edits', () => {
  assert.doesNotThrow(() =>
    assertExperimentDScope({
      ...base,
      changedPaths: [
        '.arc/architecture/contracts/approved.md',
        '.arc/architecture/scripts/check.sh',
      ],
    }),
  );
});
