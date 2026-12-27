import assert from 'node:assert/strict';
import test from 'node:test';
import { supplierAssignment } from '../../src/supplier-context.js';
import type { HostTask } from '../../src/index.js';
import type { Milestone } from '../../../direction/src/index.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

const fixture = {
  service: 'archive',
  revision: 'a'.repeat(40),
  entry: '/mount/entry',
  sha256: 'b'.repeat(64),
  lockSha256: 'c'.repeat(64),
};
const node = {
  id: 'books',
  owner: 'library',
  criteria: [],
  steps: [{ activity: 'design', checklist: [] }],
} as Milestone;

function inspect(service: string, revision = fixture.revision) {
  const shell = { verification: [], optionalChecks: ['prove'], checkServices: { prove: service } };
  const event = {
    contributionNode: node.id,
    developmentServices: { status: 0, predecessor: fixture },
  };
  const task = {
    config: { capture: { source: { revision } } },
    capture: { inspectVerification: () => ({ grants: { shell } }) },
    observations: () => [event],
    history: () => [],
  } as unknown as HostTask;
  return supplierAssignment(task, [], node, 'design', undefined);
}

test('EX-16 available check-scoped inputs precede supplier selection and confer no test result', () => {
  assert.deepEqual(inspect('archive').provisioning?.checks, [
    { command: 'prove', predecessor: fixture },
  ]);
  assert.equal(inspect('foreign').provisioning, undefined);
  assert.equal(inspect('archive', 'd'.repeat(40)).provisioning, undefined);
});
