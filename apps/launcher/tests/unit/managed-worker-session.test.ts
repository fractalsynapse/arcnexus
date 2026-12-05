import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import type { AgentInspection } from '../../../../packages/architecture/src/index.js';
import {
  AppServerConnection,
  AppServerHarness,
} from '../../../../packages/execution/src/app-server.js';
import { LocalMcp } from '../../../../packages/execution/src/mcp.js';
import { ManagedWorkers } from '../../src/managed-workers.js';
import { relayManagedTools } from '../../src/managed-tool-relay.js';
import { ManagedWorkerSession, workerThreadInput } from '../../src/managed-worker-session.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const active = { root: '/var/lib/arcnexus/repository', storage: '/var/lib/arcnexus/state/receipt' };
const configuration = {
  cwd: active.root,
  model: 'fixture',
  config: {
    web_search: 'disabled',
    mcp_servers: { arcnexus: { url: 'http://127.0.0.1/64a98ab4-8c26-426d-9365-9dbf44f8a754' } },
  },
};

test('managed workers use only the assigned checkout or a materialized activity worktree', () => {
  const scope = '3fdc6dfb24038e46415e86b866177337c4e40d2fc2150f61dd2a9b6cb6c3154f';
  assert.equal(workerThreadInput(configuration, active).cwd, active.root);
  const worktree = active.storage + '/' + scope + '/runs/7/worktree';
  assert.equal(workerThreadInput({ ...configuration, cwd: worktree }, active).cwd, worktree);
  for (const cwd of ['/run/arcnexus', active.root + '/../credentials', worktree + '/../secrets'])
    assert.throws(() => workerThreadInput({ ...configuration, cwd }, active));
});

test('managed worker tool endpoints use only a private scoped Unix socket capability', () => {
  assert.equal(
    workerThreadInput(configuration, active).toolPath,
    '/64a98ab4-8c26-426d-9365-9dbf44f8a754',
  );
  for (const url of ['http://example.test/foreign', 'http://127.0.0.1:321/host-state']) {
    const config = { ...configuration.config, mcp_servers: { arcnexus: { url } } };
    assert.throws(() => workerThreadInput({ ...configuration, config }, active));
  }
});

test('two worker sockets share native transport without sharing account or thread authority', async (t) => {
  const fixture = new BrokerFixture(t);
  const first = await fixture.worker('worker-a');
  const second = await fixture.worker('worker-b');
  await first.request('thread/start', {
    ...configuration,
    environments: [{ environmentId: 'foreign' }],
  });
  await second.request('thread/start', configuration);
  await assert.rejects(first.request('account/read', {}), /cannot call/);
  await assert.rejects(first.request('thread/unsubscribe', { threadId: 'thread-2' }), /outside/);
  assert.deepEqual(
    fixture.calls.map(({ params }) => params.environments),
    [binding('worker-a'), binding('worker-b')],
  );
  assert.ok(fixture.calls.every(({ method }) => method === 'thread/start'));
  await first.request('thread/unsubscribe', { threadId: 'thread-1' });
  await second.request('thread/unsubscribe', { threadId: 'thread-2' });
});

function binding(environmentId: string) {
  return [{ environmentId, cwd: active.root, runtimeWorkspaceRoots: [active.root] }];
}

test('a native connection reaches only the ongoing activity tool socket', async (t) => {
  const scoped = mkdtempSync(join(tmpdir(), 'arc-sockets-'));
  t.after(() => rmSync(scoped, { force: true, recursive: true }));
  const tools = fixtureTools();
  const capability = new URL(await tools.start(scoped)).pathname;
  t.after(() => tools.close());
  const relay = await relayManagedTools(scoped, capability);
  t.after(relay.close);
  const response = await fetch(relay.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await response.json()).result.tools.map((tool: { name: string }) => tool.name),
    ['fixture-check'],
  );
  assert.equal((await fetch(new URL('/another-tool', relay.url))).status, 404);
});

test('a worker cannot recycle its thread without terminal native evidence', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  await worker.request('thread/start', configuration);
  await worker.request('turn/start', {
    threadId: 'thread-1',
    input: [{ type: 'text', text: 'fixture', text_elements: [] }],
    effort: 'medium',
  });
  await assert.rejects(
    worker.request('thread/unsubscribe', { threadId: 'thread-1' }),
    /still active/,
  );
  const interrupted = once(fixture.events, 'turn/interrupt');
  const closing = fixture.closeWorker('worker-a');
  await interrupted;
  assert.equal(
    fixture.calls.some(({ method }) => method === 'thread/unsubscribe'),
    false,
  );
  fixture.finish('thread-1');
  await closing;
  assert.equal(
    fixture.calls.some(({ method }) => method === 'thread/unsubscribe'),
    true,
  );
});

test('capacity backoff continues through the real broker without another thread or double-counted tokens', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  const first = once(fixture.events, 'turn/start');
  const { reply, observed } = capacityActivation(worker, fixture.logPath);
  void reply.catch(() => {});
  await first;
  await capacityRetry(fixture, reply, 'turn-1', 12);
  await capacityRetry(fixture, reply, 'turn-2', 24);
  fixture.usage('turn-3', 30);
  fixture.publish('item/completed', {
    turnId: 'turn-3',
    item: { id: 'answer', type: 'agentMessage', text: '{"continued":true}' },
  });
  fixture.finish('thread-1', 'turn-3', 'completed');
  assert.deepEqual(await reply, { continued: true });
  assert.deepEqual(
    observed.flatMap(({ delayMs }) => delayMs ?? []),
    ['1', '2'],
  );
  assert.deepEqual(
    observed.flatMap(({ usage }) => usage?.input_tokens ?? []),
    [12, 12, 6],
  );
  assert.equal(fixture.calls.filter(({ method }) => method === 'thread/start').length, 1);
});

function capacityActivation(worker: AppServerConnection, log: string) {
  const observed: { type: string; delayMs?: string; usage?: { input_tokens: number } }[] = [];
  const reply = new AppServerHarness(worker, 'worker-a', undefined, 1n).activate({
    executable: '/usr/bin/node',
    view: capacityView(),
    log,
    signal: new AbortController().signal,
    tools: {
      url: configuration.config.mcp_servers.arcnexus.url,
      observe: (event) => {
        if (event.kind === 'event') observed.push(event.event as (typeof observed)[number]);
      },
    },
  });
  return { reply, observed };
}

function capacityView(): AgentInspection {
  return {
    component: 'fixture',
    activity: 'testing',
    actor: 'steward',
    placeholders: [],
    request: {
      input: 'Complete the original activity.',
      options: {
        workingDirectory: active.root,
        model: 'gpt-6.2-sol',
        modelReasoningEffort: 'medium',
        webSearchMode: 'disabled',
        tools: [],
      },
    },
  };
}

async function capacityRetry(
  fixture: BrokerFixture,
  reply: Promise<unknown>,
  turn: string,
  tokens: number,
) {
  const next = once(fixture.events, 'turn/start');
  fixture.usage(turn, tokens);
  fixture.finish('thread-1', turn, 'failed', {
    message: 'Selected model is at capacity.',
    codexErrorInfo: 'serverOverloaded',
  });
  await Promise.race([next, reply.then(() => assert.fail('The failed turn must continue'))]);
}

test('finished receipts recycle executor registrations with fresh bearers', async (t) => {
  const connection = new AppServerConnection(new PassThrough(), new PassThrough());
  const manager = new ManagedWorkers(connection);
  t.after(async () => {
    connection.close();
    await manager.close();
  });
  const first = await manager.allocate('first', active.root, active.storage);
  const second = await manager.allocate('second', active.root, active.storage);
  assert.notEqual(first.environment, second.environment);
  await manager.release('first', first);
  const third = await manager.allocate('third', active.root, active.storage);
  assert.equal(third.environment, first.environment);
  assert.notEqual(third.digest, first.digest);
});

function fixtureTools() {
  return new LocalMcp(
    [
      {
        name: 'fixture-check',
        description: 'One scoped tool',
        handler: 'check',
        inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
      },
    ],
    async () => ({ verified: true }),
    () => {},
  );
}

/** Emulate one native server while exercising the actual worker broker sockets. */
class BrokerFixture {
  readonly events = new EventEmitter();
  private readonly peers = new Map<string, ManagedWorkerSession>();
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  private readonly workspace = mkdtempSync(join(tmpdir(), 'arc-broker-'));
  private readonly input = new PassThrough();
  private readonly output = new PassThrough();
  private readonly server = new AppServerConnection(this.input, this.output);
  private count = 0;
  private turnCount = 0;

  /** Keep the activation transcript separate from the worker broker socket. */
  get logPath() {
    return join(this.workspace, 'capacity.jsonl');
  }

  /** Record native calls and answer them without contacting a live account. */
  constructor(private readonly context: TestContext) {
    this.output.on('data', (buffer) => this.reply(String(buffer)));
    context.after(() => {
      this.server.close();
      rmSync(this.workspace, { force: true, recursive: true });
    });
  }

  /** Connect a Host over the exact per-worker protocol tested in production. */
  async worker(environment: string) {
    const path = join(this.workspace, environment);
    let peer: ManagedWorkerSession | undefined;
    const socket = createServer((client) => {
      peer = new ManagedWorkerSession(
        client,
        this.server,
        {
          ...active,
          environment,
          tools: this.workspace,
        },
        Promise.resolve(),
      );
      this.peers.set(environment, peer);
    }).listen(path);
    await once(socket, 'listening');
    const client = createConnection(path);
    const connection = new AppServerConnection(client, client);
    this.context.after(async () => {
      await peer?.close();
      client.destroy();
      socket.close();
    });
    return connection;
  }

  /** Simulate a disconnected worker without stopping the shared account. */
  closeWorker(environment: string) {
    return this.peers.get(environment)?.close();
  }

  /** Deliver terminal evidence independently of the worker socket. */
  finish(threadId: string, id = 'turn-1', status = 'interrupted', error?: object) {
    this.publish('turn/completed', { threadId, turn: { id, status, error } });
  }

  /** Emit the native cumulative input report for the addressed turn. */
  usage(turnId: string, inputTokens: number) {
    this.publish('thread/tokenUsage/updated', { turnId, tokenUsage: { total: { inputTokens } } });
  }

  /** Write a provider notification through the real framed connection. */
  publish(method: string, params: Record<string, unknown>) {
    this.input.write(
      JSON.stringify({ method, params: { threadId: 'thread-1', ...params } }) + '\n',
    );
  }

  /** Allocate thread identities only in the fake native layer. */
  private reply(line: string) {
    const request = JSON.parse(line);
    this.calls.push(request);
    this.events.emit(request.method);
    if (request.method === 'turn/interrupt') {
      const error = { code: -32603, message: 'Interrupt acknowledgement unavailable' };
      this.input.write(JSON.stringify({ id: request.id, error }) + '\n');
      return;
    }
    const result =
      request.method === 'thread/start'
        ? { thread: { id: 'thread-' + ++this.count } }
        : request.method === 'turn/start'
          ? { turn: { id: 'turn-' + ++this.turnCount } }
          : {};
    this.input.write(JSON.stringify({ id: request.id, result }) + '\n');
  }
}
