import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { WorkflowRequests } from '../../../coordination/src/index.js';
import { dataPlugin } from '../../../data/src/index.js';
import { hostedCommandsDataPlugin } from '../../src/index.js';

export const suite = { owner: 'commands', level: 'unit', tags: [] } as const;

test('fresh Plan, Architect and explicit tasks pin staging while inventory Run retains its admission', async (t) => {
  const { context, submit, stagingHead, current, prior } = await workflowFixture(t);
  for (const request of commands) {
    await context.data.invoke(
      { principal: 'fixture', project: 'project' },
      'workflow-requests',
      'create',
      { id: randomUUID(), request },
    );
  }
  assert.deepEqual(
    submit.mock.calls.map((call) => call.arguments[3]),
    [current, current, prior, current],
  );
  assert.equal(stagingHead.mock.callCount(), 3);
});

test('a repeated submission returns its originally admitted staging revision', async (t) => {
  const { context, replay, submit, stagingHead, prior } = await workflowFixture(t);
  const scope = { principal: 'fixture', project: 'project' };
  const submission = { id: randomUUID(), request: { command: 'task_run', goal: 'Existing goal' } };
  const retained = await persist(
    { remote: 'remote', principal: scope.principal },
    submission.id,
    submission.request,
    prior,
  );
  replay.mock.mockImplementation(async () => retained);
  assert.deepEqual(
    await context.data.invoke(scope, 'workflow-requests', 'create', submission),
    retained,
  );
  assert.equal(submit.mock.callCount(), 0);
  assert.equal(stagingHead.mock.callCount(), 0);
});

test('the maintainer alone may queue and replay an exact contributor head', async (t) => {
  const { context, submit, stagingHead, current, replay } = await workflowFixture(t);
  const request = {
    command: 'task_run',
    goal: 'Review contributor pull request #17',
    contributor: { pr: '17', head: 'd'.repeat(40) },
  };
  const create = (principal: string, selection = request) =>
    context.data.invoke({ principal, project: 'project' }, 'workflow-requests', 'create', {
      id: randomUUID(),
      request: selection,
    });
  await assert.rejects(create('reader'), /maintainer/);
  await assert.rejects(create('maintainer', { ...request, goal: 'A different goal' }));
  assert.equal(stagingHead.mock.callCount(), 0);
  const result = await create('maintainer');
  assert.equal((result as { revision: string }).revision, current);
  assert.deepEqual(submit.mock.calls[0]!.arguments.slice(2, 4), [request, current]);
  replay.mock.mockImplementation(
    async () => result as Awaited<ReturnType<WorkflowRequests['submit']>>,
  );
  assert.deepEqual(await create('maintainer'), result);
  assert.equal(submit.mock.callCount(), 1);
});

const commands = [
  { command: 'task_plan' },
  { command: 'architecture_update' },
  { command: 'task_run' },
  { command: 'task_run', goal: 'An independent goal' },
] as const;

async function workflowFixture(t: TestContext) {
  const context = new Context();
  const prior = 'a'.repeat(40);
  const current = 'b'.repeat(40);
  const requests = new WorkflowRequests(new Client());
  const submit = t.mock.method(requests, 'submit', persist);
  const replay = t.mock.method(requests, 'replay', async () => undefined);
  const stagingHead = t.mock.fn(async (baseline: string) => {
    assert.equal(baseline, prior);
    return current;
  });
  await context.use(dataPlugin(() => true));
  await context.use(
    hostedCommandsDataPlugin(requests, async () => ({
      remote: 'https://github.com/example/project.git',
      revision: prior,
      stagingHead,
      contributorMaintainer: 'maintainer',
    })),
  );
  return { context, requests, submit, replay, stagingHead, current, prior };
}

const persist: WorkflowRequests['submit'] = async (_caller, id, request, revision) => ({
  id,
  request,
  revision,
  state: 'queued',
  runtime: null,
  execution: null,
  gate: null,
  outcome: null,
  version: '0',
  parallel: false,
  priority: 'background',
  waitReason: 'capacity',
});

test('retain historical Architect and strategy requests without admitting or retrying them', async (t) => {
  const { context, requests, prior, submit } = await workflowFixture(t);
  const scope = { principal: 'fixture', project: 'project' };
  const caller = { remote: 'https://github.com/example/project.git', principal: scope.principal };
  const evidence = { receipt: randomUUID(), execution: 'a'.repeat(64) };
  const inputs = [
    { command: 'architecture_update', evidence },
    { command: 'architecture_update', feedback: 'Review', evidence },
    { command: 'task_run', goal: 'Investigate', strategy: true },
  ];
  const entries = await Promise.all(
    inputs.map(async (request) => ({
      ...(await persist(caller, randomUUID(), request, prior)),
      state: 'finished' as const,
    })),
  );
  t.mock.method(requests, 'list', async () => entries);
  const invoke = (operation: string, input: unknown) =>
    context.data.invoke(scope, 'workflow-requests', operation, input);
  assert.deepEqual(await invoke('list', {}), { entries });
  for (const entry of entries) {
    t.mock.method(requests, 'read', async () => entry);
    assert.deepEqual(await invoke('read', { id: entry.id }), { ...entry, retryable: false });
    await assert.rejects(invoke('retry', { id: entry.id }), /historical/);
    await assert.rejects(invoke('create', { id: randomUUID(), request: entry.request }));
  }
  assert.equal(submit.mock.callCount(), 0);
});
