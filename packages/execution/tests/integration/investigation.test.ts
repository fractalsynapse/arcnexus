import assert from 'node:assert/strict';
import test from 'node:test';
import * as execution from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('bind the inspected checkout and predecessor to distinct evidence', () => {
  const admission = { taskID: 'original', revision: 'a'.repeat(40), reference: 'journal/3' };
  const query = {
    taskID: 'original',
    workspaceRevision: 'b'.repeat(40),
    requestedPredecessor: 'c'.repeat(40),
  };
  const other = { ...admission, taskID: 'other', revision: query.requestedPredecessor };
  const result = execution.investigationIdentity(query, [other, admission]);
  assert.equal(result.workspaceRevision, query.workspaceRevision);
  assert.equal(result.recordedRevision, admission.revision);
  assert.deepEqual(result.admissions, [admission]);
  assert.equal(result.comparison, 'mismatch');
  assert.equal(execution.investigationIdentity(query, [other]).recordedRevision, null);
  for (const revision of ['', 'a', other.revision]) {
    const unresolved = execution.investigationIdentity(query, [
      admission,
      { ...admission, revision },
    ]);
    assert.equal(unresolved.recordedRevision, null);
    assert.equal(unresolved.comparison, 'unknown');
  }
});
