import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { digest } from '../../src/edits.js';
import { LocalMcp } from '../../src/mcp.js';
import { ForeignHandoffScenario, plan, requester } from '../fixtures/foreign-handoff.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

/** Exercise the actual mapped writer with the caller's captured identity, never the supplier's. */
async function assertRefusals(scenario: ForeignHandoffScenario) {
  const input = { milestone: { id: requester.id }, acceptance: requester.criteria };
  const selection = { component: requester.owner, activity: 'implementation' };
  const request = scenario.architecture.request(scenario.task.capture, selection, input);
  const actions = new ActivationTools(scenario.task, selection, input, scenario.signal);
  const host = new LocalMcp(
    request.request.options.tools,
    (tool, args) => actions.invoke(tool, args),
    () => {},
  );
  const client = new Client({ name: 'supplier-confinement', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
    for (const [path, owners] of [
      ['other.txt', 'other'],
      ['uncovered.txt', 'none'],
      ['collision.txt', 'other, owner'],
    ]) await assertRefusal(client, scenario, path!, owners!);
  } finally {
    await client.close();
    await host.close();
  }
}

/** Require complete owner diagnostics and exact unchanged bytes, including absent targets. */
async function assertRefusal(
  client: Client,
  scenario: ForeignHandoffScenario,
  path: string,
  owners: string,
) {
  const target = join(scenario.workspace, path);
  const before = existsSync(target) ? readFileSync(target, 'utf8') : null;
  const observations = scenario.task.observations<any>().filter(({ editReceipt }) => editReceipt);
  const result = await client.callTool({
    name: 'checked-edit',
    arguments: { path, expected: before === null ? null : digest(before), content: 'Unauthorized' },
  });
  assert(result.isError, JSON.stringify(result));
  const text = JSON.stringify(result.content);
  assert(text.includes(path), text);
  assert(text.includes('captured owners: ' + owners), text);
  assert.equal(existsSync(target) ? readFileSync(target, 'utf8') : null, before);
  assert.deepEqual(
    scenario.task.observations<any>().filter(({ editReceipt }) => editReceipt),
    observations,
  );
}

test('supplier request and complete return preserve captured caller write confinement', async (t) => {
  const scenario = new ForeignHandoffScenario(t, plan, true);
  const capture = scenario.task.capture;
  const revision = capture.source.revision;
  await assertRefusals(scenario);
  assert.equal((await scenario.run()).kind, 'repair');
  scenario.mode = 'handoff';
  const outcome = await scenario.run();
  assert(outcome.kind === 'supplier');
  scenario.schedule(outcome);
  await scenario.supply();
  scenario.mode = 'resume';
  assert.equal((await scenario.run()).kind, 'completed');
  await assertRefusals(scenario);
  assert.strictEqual(scenario.task.capture, capture);
  assert.equal(scenario.task.capture.source.revision, revision);
  scenario.assertRetained();
});
