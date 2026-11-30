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
    })),
  );
  return { context, submit, replay, stagingHead, current, prior };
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
});
