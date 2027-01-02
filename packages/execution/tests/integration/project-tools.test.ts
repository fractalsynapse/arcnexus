import { EventEmitter, once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { dataPlugin } from '../../../data/src/index.js';
import { shellPlugin } from '../../../shell/src/index.js';
import { servicePlugin } from '../../../service/src/index.js';
import { resolveCapabilities } from '../../../architecture/src/index.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { ParserAdapter } from '../../../foundation/src/index.js';
import { confinedBash, projectTools } from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

async function plugins() {
  const context = new Context();
  await context.use(shellPlugin);
  await context.use(servicePlugin);
  await context.use(dataPlugin(() => true));
  return context;
}

async function fixture(bash: ParserAdapter = async (text) => text, commands = ['printf']) {
  const context = await plugins();
  const grants = resolveCapabilities(
    {
      environments: { linux: { bash: 'approved', commands, scripts: [] } },
      groups: {},
      resources: ['activities'],
    },
    {
      environment: 'linux',
      shell: { commands },
      data: { resources: ['activities'] },
      verification: [],
    },
    'test',
  );
  const events: string[] = [];
  const runtime = {
    scope: { principal: 'reviewer', project: 'a' },
    relations: [{ name: 'activities', fields: [], meaning: 'Attempts', relationships: [] }],
    bash,
    sql: async (text: string) => text,
  };
  const host = await projectTools(context, grants, runtime, (_name, _error, event) => {
    if (event) events.push(event.phase);
  });
  return { host, events };
}

async function connect(t: TestContext, host: Awaited<ReturnType<typeof fixture>>['host']) {
  const client = new Client({ name: 'agent', version: '1' });
  t.after(async () => {
    await client.close();
    await host.close();
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  return client;
}

test('EX-16 only shell, data and service reach the agent and every parser validates its own grant', async (t) => {
  const { host, events } = await fixture();
  const client = await connect(t, host);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['shell', 'data', 'service'],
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
  assert.ok((await call('service', 'docker', 'ps')).isError);
  assert.equal(events.filter((event) => event === 'refused').length, 4);
});

test('EX-16 discovery explains parser actions and corrects an unavailable action', async (t) => {
  const { host } = await fixture();
  const client = await connect(t, host);
  for (const { name, description } of (await client.listTools()).tools) {
    const parser = name === 'shell' ? 'bash' : name === 'data' ? 'sql' : 'docker';
    assert.ok(description && description.includes('action="index"'));
    assert.ok(description.includes('action="' + parser + '"'));
    assert.ok(description.includes('exec'));
    const result = await client.callTool({ name, arguments: { action: 'run', exec: 'x' } });
    assert.ok(result.isError);
    assert.deepEqual((result.content as unknown[]).slice(1), [
      {
        type: 'text',
        text:
          'Parser unavailable: run. Available actions: index' +
          (name === 'service' ? '' : ', ' + parser),
      },
    ]);
  }
});

test('EX-16 a Shell without commands offers only index after a refusal', async (t) => {
  const { host } = await fixture(undefined, []);
  const client = await connect(t, host);
  const result = await client.callTool({
    name: 'shell',
    arguments: { action: 'bash', exec: 'printf ok' },
  });
  assert.ok(result.isError);
  assert.deepEqual((result.content as unknown[]).slice(1), [
    { type: 'text', text: 'Parser unavailable: bash. Available actions: index' },
  ]);
});

async function interruptible(
  t: TestContext,
  service?: () => Promise<{ status: number; stdout: string; stderr: string }>,
) {
  const workspace = mkdtempSync(join(tmpdir(), 'arc-bash-observe-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const controller = new AbortController();
  const stop = async () => {
    controller.abort(new Error('Operator cancellation'));
    return { status: 0, stdout: '', stderr: '' };
  };
  const version = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const bash = await confinedBash({
    version,
    workspace,
    signal: controller.signal,
    executables: ['arc-stop'],
    services: new Map([['arc-stop', service ?? stop]]),
  });
  return fixture(bash, ['printf', 'false', 'arc-stop']);
}

test(
  'EX-16 and EX-26 distinguish refusal, exit and cancellation with partial diagnostics',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { host, events } = await interruptible(t);
    const client = await connect(t, host);
    const run = (exec: string) =>
      client.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
    await run('unavailable');
    await run('printf ok');
    const failure = await run('printf diagnostic >&2; false');
    const interrupted = await run('printf partial; printf stopped >&2; arc-stop');
    assert.deepEqual(
      events.filter((phase) => phase !== 'started'),
      ['refused', 'completed', 'failed', 'interrupted'],
    );
    assert.equal(failure.isError, true);
    assert.deepEqual((failure.content as unknown[]).slice(1), [
      { type: 'text', text: JSON.stringify({ status: 1, stdout: '', stderr: 'diagnostic' }) },
    ]);
    assert.equal(interrupted.isError, true);
    for (const text of ['Operator cancellation', 'partial', 'stopped', 'interrupted'])
      assert.ok(JSON.stringify(interrupted.content).includes(text));
  },
);

test(
  'EX-16 closing the endpoint interrupts the shell but drains an admitted service',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const gate = new EventEmitter();
    const effects: string[] = [];
    const { host, events } = await interruptible(t, async () => {
      if (!effects.length) {
        gate.emit('entered');
        await once(gate, 'release');
      }
      effects.push('committed');
      return { status: 0, stdout: 'ok', stderr: '' };
    });
    const client = await connect(t, host);
    const reply = client
      .callTool({
        name: 'shell',
        arguments: { action: 'bash', exec: 'printf received; arc-stop; arc-stop' },
      })
      .catch(() => undefined);
    await once(gate, 'entered');
    const closing = host.close();
    gate.emit('release');
    await closing;
    await reply;
    assert.deepEqual(effects, ['committed']);
    assert.deepEqual(events, ['started', 'interrupted']);
  },
);
