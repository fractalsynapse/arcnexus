import { checkout, storage } from '../../src/host-runtime.js';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import {
  AppServerConnection,
  managedCodexWorker as endpoint,
} from '../../../../packages/execution/src/app-server.js';
import { LocalMcp } from '../../../../packages/execution/src/mcp.js';
import { ManagedWorkers } from '../../src/managed-workers.js';
import { relayManagedTools } from '../../src/managed-tool-relay.js';
import { ManagedWorkerSession, workerThreadInput } from '../../src/managed-worker-session.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

const active = { root: checkout, storage: join(storage, 'receipt') };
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
  for (const cwd of [
    '/workspace/',
    '/workspace/subdir',
    '/workspace/../workspace',
    worktree.replace('/receipt/', '/sibling/'),
    '/run/arcnexus',
    active.root + '/../credentials',
    worktree + '/../secrets',
  ])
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
  const started = await first.request('thread/start', {
    ...configuration,
    cwd: '/workspace',
    environments: [{ environmentId: 'foreign' }],
  });
  assert.deepEqual(started, { thread: { id: 'thread-1' }, model: 'reported' });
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
    ['shell', 'data', 'service'],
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

test('executor registration waits for the Host control connection', async (t) => {
  const calls: string[] = [];
  const account = {
    request: async (method: string) => {
      calls.push(method);
      return {};
    },
    signal: new AbortController().signal,
  } as unknown as AppServerConnection;
  const manager = new ManagedWorkers(account);
  t.after(() => manager.close());
  const lease = await manager.allocate('ordering', active.root, active.storage);
  const attach = (
    lease as unknown as { attachPublished(address: string): Promise<void> }
  ).attachPublished('127.0.0.1:41234');
  await Promise.resolve();
  assert.equal(calls.includes('environment/add'), false);
  const socket = createConnection(join(lease.control, endpoint.listener));
  t.after(() => socket.destroy());
  await once(socket, 'connect');
  await attach;
  assert.equal(calls.includes('environment/add'), true);
});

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
    async () => ({ verified: true }),
    () => {},
  );
}

/** Emulate one native server while exercising the actual worker broker sockets. */
class BrokerFixture {
  reportedModel?: string;
  account = 'user@fixture.test';
  incompatible = false;
  foreignWorkspace = false;
  readonly events = new EventEmitter();
  private readonly peers = new Map<string, ManagedWorkerSession>();
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  private readonly workspace = mkdtempSync(join(tmpdir(), 'arc-broker-'));
  private readonly input = new PassThrough();
  private readonly output = new PassThrough();
  private readonly server = new AppServerConnection(this.input, this.output);
  private count = 0;

  /** Record native calls and answer them without contacting a live account. */
  constructor(private readonly context: TestContext) {
    this.output.on('data', (buffer) => this.reply(String(buffer)));
    context.after(() => {
      this.server.close();
      rmSync(this.workspace, { force: true, recursive: true });
    });
  }

  /** Connect a Host over the exact per-worker protocol tested in production. */
  async worker(environment: string, request = 'receipt') {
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
          lineage: { home: this.workspace, remote: 'project', request },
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
  finish(threadId: string, status = 'interrupted') {
    this.input.write(
      JSON.stringify({
        method: 'turn/completed',
        params: { threadId, turn: { id: 'turn-1', status } },
      }) + '\n',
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
    if (request.method === 'thread/read') {
      const settings = this.calls.findLast((c) => c.method === 'thread/settings/update')!.params;
      const thread = {
        id: settings.threadId,
        environments: this.foreignWorkspace ? binding('foreign') : settings.environments,
        status: { type: 'idle' },
        ephemeral: false,
        model: this.reportedModel ?? settings.model,
        reasoningEffort: settings.effort,
      };
      this.input.write(JSON.stringify({ id: request.id, result: { thread } }) + '\n');
      return;
    }
    const result = this.result(request.method, request.params);
    this.input.write(JSON.stringify({ id: request.id, result }) + '\n');
  }

  /** Return transport-only state, without invoking an agent. */
  private result(method: string, params: Record<string, unknown>) {
    if (method === 'account/read')
      return { account: { type: 'chatgpt', email: this.account, workspaceName: null } };
    if (method === 'turn/start') return { turn: { id: 'turn-1' } };
    const create = method === 'thread/start';
    if (!create && method !== 'thread/resume') return {};
    const prior = this.incompatible ? 'alien' : params.threadId;
    return {
      thread: {
        id: create ? 'thread-' + ++this.count : prior,
        ephemeral: create ? params.ephemeral : false,
        status: { type: 'idle' },
      },
      model: 'reported',
    };
  }
}

test('a completed turn permits a correction on the same worker thread', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  await worker.request('thread/start', configuration);
  const threadId = 'thread-1';
  const turn = {
    threadId,
    input: [{ type: 'text', text: 'fixture', text_elements: [] }],
    effort: 'medium',
  };
  await worker.request('turn/start', turn);
  await assert.rejects(worker.request('turn/start', turn), /active turn/);
  fixture.finish(threadId, 'completed');
  await worker.request('turn/start', turn);
  await assert.rejects(worker.request('thread/unsubscribe', { threadId }), /still active/);
  fixture.finish(threadId, 'interrupted');
  await assert.rejects(worker.request('turn/start', turn), /Only a completed turn/);
  await worker.request('thread/unsubscribe', { threadId });
});

test('conversations sharing one relay can be revisited with a new model but cannot overlap', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  const open = () => worker.request('thread/start', configuration);
  await open();
  const run = (threadId: string, model: string) =>
    worker.request('turn/start', {
      threadId,
      model,
      input: [{ type: 'text', text: 'task', text_elements: [] }],
      effort: 'medium',
    });
  await run('thread-1', 'sol');
  await assert.rejects(open(), /active/);
  fixture.finish('thread-1', 'completed');
  await open();
  await run('thread-2', 'astra');
  await assert.rejects(run('thread-1', 'luna'), /active/);
  fixture.finish('thread-2', 'completed');
  await run('thread-1', 'luna');
  fixture.finish('thread-1', 'completed');
  for (const threadId of ['thread-1', 'thread-2'])
    await worker.request('thread/unsubscribe', { threadId });
  assert.deepEqual(
    fixture.calls.filter((c) => c.method === 'turn/start').map((c) => c.params.model),
    ['sol', 'astra', 'luna'],
  );
});

test('a mismatched settings readback stops a model transition before inference', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  await worker.request('thread/start', configuration);
  fixture.reportedModel = 'different';
  const params = {
    threadId: 'thread-1',
    model: 'sol',
    effort: 'medium',
    input: [{ type: 'text', text: 'task', text_elements: [] }],
  };
  await assert.rejects(worker.request('turn/start', params), /model mismatch/);
  assert.ok(!fixture.calls.some((c) => c.method === 'turn/start'));
});

const continuity = { key: 'd'.repeat(64) };
const recover = { ...configuration, continuity: { ...continuity, expected: 'thread-1' } };

test('EX-45 a replaced worker resumes only its pinned native thread with a new environment and relay', async (t) => {
  const f = new BrokerFixture(t);
  const a = await f.worker('old');
  await a.request('thread/start', { ...configuration, continuity });
  const b = await f.worker('replacement');
  await assert.rejects(b.request('thread/start', recover), /active/);
  await f.closeWorker('old');
  const restored = await b.request('thread/start', recover);
  assert.deepEqual(restored, { thread: { id: 'thread-1' }, model: 'reported' });
  const starts = f.calls.filter((c) => c.method === 'thread/start');
  assert.equal(starts.length, 1);
  assert.equal(starts[0]?.params.ephemeral, false);
  const resumed = f.calls.find((c) => c.method === 'thread/resume')!.params;
  assert.equal(resumed.threadId, 'thread-1');
  assert.notDeepEqual(resumed.config, starts[0]?.params.config);
  assert.deepEqual(
    f.calls.findLast((c) => c.method === 'thread/settings/update')?.params.environments,
    binding('replacement'),
  );
  assert(!f.calls.some((c) => c.method === 'turn/start'));
});

test('EX-45 a missing record, foreign receipt, account, workspace or wrong native ID cannot start a substitute', async (t) => {
  const f = new BrokerFixture(t);
  const worker = await f.worker('original');
  await assert.rejects(worker.request('thread/start', recover));
  await worker.request('thread/start', { ...configuration, continuity });
  await f.closeWorker('original');
  const other = await f.worker('foreign', 'elsewhere');
  await assert.rejects(other.request('thread/start', recover));
  const b = await f.worker('recovery');
  await assert.rejects(b.request('thread/resume', { threadId: 'thread-1' }));
  await assert.rejects(
    b.request('thread/start', { ...recover, continuity: { ...continuity, expected: 'thread-2' } }),
  );
  const account = f.account;
  f.account = 'replacement@fixture.test';
  await assert.rejects(b.request('thread/start', recover));
  f.account = account;
  assert(!f.calls.some((c) => c.method === 'thread/resume'));
  f.foreignWorkspace = true;
  await assert.rejects(b.request('thread/start', recover));
  f.foreignWorkspace = false;
  f.incompatible = true;
  await assert.rejects(b.request('thread/start', recover));
  assert.equal(f.calls.filter((c) => c.method === 'thread/start').length, 1);
  assert(!f.calls.some((c) => c.method === 'turn/start'));
});

test('distinct active relay bindings can overlap on one worker without interrupting siblings', async (t) => {
  const fixture = new BrokerFixture(t);
  const worker = await fixture.worker('worker-a');
  const start = async (threadId: string, params: Record<string, unknown>) => {
    await worker.request('thread/start', params);
    await worker.request('turn/start', {
      threadId,
      input: [{ type: 'text', text: 'assessment', text_elements: [] }],
      effort: 'medium',
    });
  };
  await start('thread-1', configuration);
  const config = {
    ...configuration.config,
    mcp_servers: { arcnexus: { url: 'http://127.0.0.1/7ded4ddc-e0ca-4ad2-9981-a26d57bbf5b9' } },
  };
  await start('thread-2', { ...configuration, config });
  fixture.finish('thread-2', 'completed');
  await worker.request('thread/unsubscribe', { threadId: 'thread-2' });
  await assert.rejects(worker.request('thread/unsubscribe', { threadId: 'thread-1' }), /active/);
  fixture.finish('thread-1', 'completed');
  await worker.request('thread/unsubscribe', { threadId: 'thread-1' });
});
