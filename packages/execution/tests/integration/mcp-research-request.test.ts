import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { workerMcp, native } from '../fixtures/worker-mcp.js';
export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'research', 'recovery'],
} as const;
const request = {
  question: 'Which upstream behavior applies?',
  decision: 'Choose the correct implementation',
};
const command = 'arc-research request';

async function research(t: TestContext, permitted = true) {
  const { call, task, activation, activate } = await workerMcp(t, {
    commands: [command],
    research: permitted,
  });
  const records = () =>
    task.observations<{ projectRequest?: unknown }>().filter((e) => e.projectRequest);
  async function accept(fields = request) {
    await call(command, fields);
    assert.equal(records().length, 1);
    assert.deepEqual(activation.finish({}), { kind: 'research', ...fields });
    assert.deepEqual(activate().finish({}), records()[0]!.projectRequest);
  }
  async function refuse(fields: object) {
    await assert.rejects(call(command, fields));
    assert.equal(records().length, 0);
    assert.equal(activation.requestedHandoff, false);
  }
  return { accept, refuse };
}

for (const permitted of [true, false])
  test('MCP enforces research declaration ' + permitted, native, async (t) => {
    const scenario = await research(t, permitted);
    if (permitted) await scenario.accept();
    else await scenario.refuse(request);
  });
for (const args of [{ ...request, question: '   ' }, { question: request.question }])
  test('MCP research repair ' + JSON.stringify(args), native, async (t) => {
    const scenario = await research(t);
    await scenario.refuse(args);
    await scenario.accept({
      question: ' ' + request.question + ' ',
      decision: ' ' + request.decision + ' ',
    });
  });
test(
  'MCP preserves complete detailed research questions and decision context',
  native,
  async (t) => {
    const scenario = await research(t);
    await scenario.accept({
      question: 'Research the complete requirements and interactions. '.repeat(100),
      decision: 'Explain alternatives, evidence and consequences for the implementation. '.repeat(
        100,
      ),
    });
  },
);
