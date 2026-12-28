import { prospectiveChecks } from '../../src/verification-prerequisite.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestActivity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { bindAssignmentSequence } from '../../../direction/src/index.js';
import * as execution from '../../src/index.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

const path = '.arc/architecture/components/acting.yaml';
const command = 'npm test -- {owner}';
const activity = { ...requestActivity, shell: { commands: ['npm test'] } };
const capture = requestAuthority({
  activityFlow: { sequence: ['prove', 'deliver'], requested: [] },
  activities: {
    prove: { ...activity, shell: { ...activity.shell, optionalChecks: [command] } },
    deliver: { ...activity, verification: [command] },
  },
});
const consumer = bindAssignmentSequence(capture, {
  owner: 'acting',
  id: 'batch',
  intent: 'implement',
  criteria: [],
  dependsOn: [],
});
const provider = {
  ...consumer,
  id: 'later',
  owner: 'other',
  dependsOn: [consumer.id],
  catalogPaths: [path],
};
const binding = {
  owner: 'acting',
  activity: 'deliver',
  command: 'npm test -- acting',
  mode: 'required' as const,
};
test('schedule existing exact supervised checks before the consumer without granting new commands', () => {
  const prepare = execution.verificationPrerequisite;
  assert.equal(typeof prepare, 'function');
  for (const changed of [
    { owner: 'plain' },
    { activity: 'prove' },
    { mode: 'regression' as const },
    { fixture: 'postgresql' as const },
    { command: 'npm test -- acting --extra' },
  ])
    assert.equal(prepare(capture, consumer, [provider], [{ ...binding, ...changed }]), undefined);
  assert.equal(prepare(capture, consumer, [], [binding]), undefined);
  const review = prepare(
    capture,
    consumer,
    [provider],
    [binding, { ...binding, activity: 'prove', mode: 'regression' }],
  );
  assert(review);
  assert.equal(review.index, 0);
  assert.notEqual(review.stage.id, provider.id);
  assert.deepEqual(review.stage.catalogPaths, [path]);
  assert.deepEqual(provider.dependsOn, ['batch']);
  assert.equal(
    capture.inspectVerification('acting', 'prove').grants.shell.supervisedChecks,
    undefined,
  );
});

test('new supervised checks need unstarted required owner work and cannot replace retained checks', () => {
  const entry = { command: 'npm test -- new', supervised: true };
  function after(verification: (string | object)[]) {
    return requestAuthority({
      activityFlow: { sequence: ['prove', 'deliver'], requested: [] },
      activities: {
        prove: { ...activity, shell: { ...activity.shell, optionalChecks: [command, entry] } },
        deliver: { ...activity, verification },
      },
    });
  }
  const pending = after([command, entry]);
  const ready = (activity: string, updated = pending) =>
    prospectiveChecks(capture, updated, 'acting', activity, [consumer]);
  assert(ready('prove'));
  assert(ready('deliver'));
  assert(!ready('deliver', after([entry])));
  assert(!ready('prove', after([command])));
  assert(!prospectiveChecks(capture, pending, 'acting', 'prove', [provider]));
});

test('planning reports later consumers and undeclared deployed routes without granting them', () => {
  const source = {
    ...capture.source,
    relativeImports: () => [
      { file: 'other/tests/unit/receipt.ts', target: 'acting/api.ts' },
      { file: 'acting/local.ts', target: 'acting/api.ts' },
    ],
  };
  const facts = execution.integrationInputs({ ...capture, source }, [binding]);
  assert.deepEqual(facts.consumers, [
    {
      owner: 'acting',
      consumer: 'other',
      file: 'other/tests/unit/receipt.ts',
      target: 'acting/api.ts',
    },
  ]);
  assert.deepEqual(facts.unbound, [binding]);
  assert.equal(
    capture.inspectVerification('acting', 'deliver').grants.shell.supervisedChecks,
    undefined,
  );
});
