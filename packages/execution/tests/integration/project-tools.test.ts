import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { dataPlugin } from '../../../data/src/index.js';
import { shellPlugin } from '../../../shell/src/index.js';
import { resolveCapabilities } from '../../../architecture/src/index.js';
import { projectTools } from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

async function fixture() {
  const context = new Context();
  await context.use(shellPlugin);
  await context.use(dataPlugin(() => true));
  const grants = resolveCapabilities(
    {
      environments: { linux: { bash: 'approved', commands: ['printf'], scripts: [] } },
      groups: {},
      resources: ['activities'],
    },
    {
      environment: 'linux',
      shell: { commands: ['printf'] },
      data: { resources: ['activities'] },
      verification: [],
    },
    'test',
  );
  const events: string[] = [];
  const runtime = {
    scope: { principal: 'reviewer', project: 'a' },
    relations: [{ name: 'activities', fields: [], meaning: 'Attempts', relationships: [] }],
    bash: async (text: string) => text,
    sql: async (text: string) => text,
  };
  const host = await projectTools(context, grants, runtime, (name, error) =>
    events.push(error ? 'refused' : name),
  );
  return { host, events };
}

test('EX-16 only shell and data reach the agent and every parser validates its own grant', async (t) => {
  const { host, events } = await fixture();
  const client = new Client({ name: 'agent', version: '1' });
  t.after(async () => {
    await client.close();
    await host.close();
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['shell', 'data'],
  );
  for (const tool of tools) {
    assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}), ['action', 'exec']);
    assert.ok(
      !(await client.callTool({ name: tool.name, arguments: { action: 'index' } })).isError,
    );
  }
  const call = (name: string, action: string, exec: string) =>
    client.callTool({ name, arguments: { action, exec } });
  assert.ok(!(await call('shell', 'bash', 'printf ok')).isError);
  assert.ok(!(await call('data', 'sql', 'SELECT * FROM activities')).isError);
  assert.ok((await call('data', 'sql', 'SELECT * FROM unrelated')).isError);
  assert.ok((await call('shell', 'bash', 'unavailable')).isError);
  assert.ok((await call('activity-call', 'bash', 'printf ok')).isError);
  assert.equal(events.filter((event) => event === 'refused').length, 3);
});
