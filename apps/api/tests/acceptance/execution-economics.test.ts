import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { WorkflowRequests } from '../../../../packages/coordination/src/index.js';
import { historyGateway, admitHistory } from '../fixtures/project-history.js';
import { append, hostedDatabase } from '../fixtures/hosted-platform.js';
export const suite = { owner: 'api-app', level: 'acceptance', tags: ['postgresql'] } as const;
async function recordEvents(repository: string, execution: string, events: object[]) {
  for (const [i, event] of events.entries())
    await append(repository, execution, i + 1, 'event', event);
}
function example() {
  const producer = { owner: 'producer', activity: 'testing', milestone: 'behavior' };
  const check = { id: 'fixture', status: 0, durationMs: 11 };
  const attempt = { check, checkInput: 'same' };
  return [
    { assignmentActivity: producer },
    { editReceipt: { before: 'a', after: 'b', path: 'a.ts' } },
    { check: { ...check, status: 1 }, scope: { expected: 'fail' } },
    { projectRequest: { kind: 'supplier', milestone: 'schema' } },
    { assignmentActivity: { ...producer, owner: 'supplier', milestone: 'schema' } },
    attempt,
    { ...attempt, reusedFrom: 'prior' },
    attempt,
    { assignmentActivity: producer },
    { outcome: { kind: 'cancelled' } },
  ];
}
test(
  'engineering economics trace supplier return and distinguish repeated checks from reuse',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, client, get } = await historyGateway(t);
    const execution = 'engineering';
    await recordEvents(repository, execution, example());
    const response = await get('/economics?execution=' + execution);
    assert.equal(response.status, 200);
    const value = await response.json();
    assert.equal(value.firstEdit.sequence, '2');
    assert.equal(value.firstExpectedFailure.sequence, '3');
    assert.equal(value.suppliers[0].returned.sequence, '9');
    assert.equal(value.checks[2].comparableTo.sequence, '6');
    assert.equal(value.checks.length, 3);
    assert.equal(value.reused, 1);
    assert.equal(value.segments.length, 3);
    assert.equal(value.segments[2].previous?.sequence, '1');
    assert.equal(value.delivery.firstPass, null);
    assert.equal(value.delivery.merged, undefined);
    assert.deepEqual(
      (await client.callTool({ name: 'read_execution_economics', arguments: { execution } }))
        .structuredContent,
      value,
    );
  },
);

test(
  'a running receipt retains the operator explanation after cancellation settles',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, principal, client, database, get } = await historyGateway(t, true);
    await append(repository, 'observed', 1, 'started', {}, 1, 0);
    await admitHistory(database, repository);
    const requests = new WorkflowRequests(database);
    const caller = { remote: repository, principal },
      id = randomUUID(),
      revision = 'revision';
    const owner = { remote: repository, worker: 'test', revision, request: id };
    await requests.submit(caller, id, { command: 'task_run', goal: 'Example' }, revision);
    assert.equal((await requests.claim(owner))?.id, id);
    await requests.bind(owner, id, 'observed');
    const reason = 'Remaining work exceeds the recorded delivery window';
    const cancel = await client.callTool({ name: 'cancel_workflow', arguments: { id, reason } });
    assert.ok(!cancel.isError, JSON.stringify(cancel.content));
    await requests.settle(owner, id, { kind: 'cancelled', reason: 'Cancelled by operator' });
    assert.deepEqual((await (await get('/economics?execution=observed')).json()).operatorReasons, [
      reason,
    ]);
  },
);

test(
  'economics separates first review, corrections and actual delivery',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, get, client } = await historyGateway(t);
    const execution = 'repaired';
    const events = [
      { activation: { owner: 'producer', step: 'testing', outcome: { kind: 'repair' } } },
      { activation: { owner: 'producer', step: 'review', outcome: { kind: 'escalation' } } },
      { verdict: { kind: 'rejected' } },
      { verdict: { kind: 'accepted' } },
      { outcome: { kind: 'merged', commit: 'landed' } },
    ];
    await recordEvents(repository, execution, events);
    const result = await (await get('/economics?execution=' + execution)).json();
    assert.partialDeepStrictEqual(result.delivery, {
      firstPass: false,
      repairs: 1,
      escalations: 1,
      rejections: 1,
      firstAcceptance: { sequence: '4' },
      merged: { sequence: '5', commit: 'landed' },
    });
    assert.deepEqual(
      (await client.callTool({ name: 'read_execution_economics', arguments: { execution } }))
        .structuredContent,
      result,
    );
  },
);

test(
  'survey ties refusals and changed paths to an actor without publishing raw diagnostics',
  { skip: !hostedDatabase },
  async (t) => {
    const { repository, get, client } = await historyGateway(t);
    const execution = 'discover';
    const actor = { component: 'producer', activity: 'testing' };
    const operation = { ...actor, name: 'read-file', phase: 'refused', refusal: 'private reason' };
    const editReceipt = { path: 'fix.ts', before: 'a', after: 'b' };
    const events = [
      { nativeStarted: { ...actor, activation: 'a' } },
      { operation },
      { editReceipt },
      { editReceipt },
      { activation: { owner: 'producer', step: 'testing', outcome: { kind: 'completed' } } },
    ];
    await recordEvents(repository, execution, events);
    const result = await (await get('/survey?execution=' + execution + '&groupBy=activity')).json();
    assert.partialDeepStrictEqual(result.components, [
      {
        ...actor,
        changedFiles: 1,
        completions: 1,
        refusals: [{ operation: 'read-file', count: 1, latest: { execution, sequence: '2' } }],
      },
    ]);
    assert(!JSON.stringify(result).includes('private reason'));
    const args = { execution, groupBy: 'activity' };
    const reply = await client.callTool({ name: 'survey_project_activity', arguments: args });
    assert.deepEqual(reply.structuredContent, result);
  },
);
