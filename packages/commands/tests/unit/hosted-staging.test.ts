import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import { WorkflowRequests } from '../../../coordination/src/index.js';
import { dataPlugin } from '../../../data/src/index.js';
import { hostedCommandsDataPlugin } from '../../src/index.js';

export const suite = { owner: 'commands', level: 'unit', tags: [] } as const;

test('fresh Plan and Architect pin current staging while Run keeps its goal admission', async (t) => {
  const { context, submit, stagingHead, current, prior } = await workflowFixture(t);
  for (const command of ['task_plan', 'architecture_update', 'task_run'] as const) {
    await context.data.invoke(
      { principal: 'fixture', project: 'project' },
      'workflow-requests',
      'create',
      { id: randomUUID(), request: { command } },
    );
  }
  assert.deepEqual(
    submit.mock.calls.map((call) => call.arguments[3]),
    [current, current, prior],
  );
  assert.equal(stagingHead.mock.callCount(), 2);
});

async function workflowFixture(t: TestContext) {
  const context = new Context();
  const prior = 'a'.repeat(40);
  const current = 'b'.repeat(40);
  const requests = new WorkflowRequests(new Client());
  const persist: WorkflowRequests['submit'] = async (_caller, id, request, revision) => ({
    id,
    request,
    revision,
    state: 'queued',
    runtime: null,
    execution: null,
    gate: null,
    outcome: null,
  });
  const submit = t.mock.method(requests, 'submit', persist);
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
  return { context, submit, stagingHead, current, prior };
}
