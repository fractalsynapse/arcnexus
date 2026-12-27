import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LocalMcp } from '../../src/mcp.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

interface Observation {
  call: string;
  phase: string;
  args?: unknown;
  result?: unknown;
  durationMs?: number;
}

/** Inspect actual local MCP dispatch rather than relying on provider-reported tool claims. */
class McpScenario {
  readonly observations: Observation[] = [];
  readonly client = new Client({ name: 'observations', version: '1' });
  readonly host: LocalMcp;

  /** Bind controlled read results and observe full calls and refusals through the real SDK. */
  constructor(t: TestContext) {
    this.host = new LocalMcp(
      async () => ['complete café 🛠', 'another file'],
      (_name: string, _error?: string, event?: Observation) => {
        if (event) this.observations.push(event);
      },
    );
    t.after(async () => {
      await this.client.close();
      await this.host.close();
    });
  }

  /** Assert one canonical host attempt has both its complete input and actual outcome. */
  async run() {
    await this.client.connect(new StreamableHTTPClientTransport(new URL(await this.host.start())));
    const args = { action: 'bash', exec: 'ls' };
    const result = await this.client.callTool({ name: 'shell', arguments: args });
    assert(!result.isError);
    assert.equal(this.observations.length, 2);
    assert.equal(this.observations[0]?.phase, 'started');
    assert.deepEqual(this.observations[0]?.args, args);
    assert.equal(this.observations[1]?.call, this.observations[0]?.call);
    assert.deepEqual(this.observations[1]?.result, result);
    assert((this.observations[1]?.durationMs ?? -1) >= 0);
    await this.client.callTool({ name: 'unmapped-operation', arguments: {} });
    assert.equal(this.observations.at(-1)?.phase, 'refused');
  }
}

test('EX-26: MCP observes complete call/result pairs and correlated refusals', async (t) => {
  await new McpScenario(t).run();
});

test('a continuing conversation advertises only the two parsers and refuses old envelopes', async (t) => {
  const scenario = new McpScenario(t);
  const address = await scenario.host.start();
  await scenario.client.connect(new StreamableHTTPClientTransport(new URL(address)));
  const { tools } = await scenario.client.listTools();
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['shell', 'data', 'service'],
  );
  for (const name of ['activity-call', 'activity-tools', 'checked-edit']) {
    const result = await scenario.client.callTool({
      name,
      arguments: { name: 'list-files', arguments: { path: '.' } },
    });
    assert.equal(result.isError, true);
    assert.equal(scenario.observations.at(-1)?.phase, 'refused');
  }
  const result = await scenario.client.callTool({
    name: 'data',
    arguments: { action: 'index', unexpected: true },
  });
  assert.equal(result.isError, true);
  assert.equal(scenario.observations.at(-1)?.phase, 'refused');
});

test('EX-16 complete results remain readable from the leading reference only during their activation', async (t) => {
  const connect = async () => {
    const { client, host } = new McpScenario(t);
    await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
    return client;
  };
  const client = await connect();
  const other = await connect();
  for (const name of ['data', 'shell', 'unmapped']) {
    const result = await client.callTool({ name, arguments: { action: 'index' } });
    const [header, payload] = result.content as { text: string }[];
    const { uri, bytes, sha256 } = JSON.parse(header!.text);
    assert.match(uri, /^arcnexus-result:/);
    assert.equal(bytes, Buffer.byteLength(payload!.text));
    assert.equal(sha256, createHash('sha256').update(payload!.text).digest('hex'));
    const read = await client.readResource({ uri });
    assert.deepEqual(read.contents, [{ uri, text: payload!.text }]);
    await assert.rejects(other.readResource({ uri }), /unavailable/);
    await assert.rejects(client.readResource({ uri: uri + '/../secret' }), /unavailable/);
  }
});
