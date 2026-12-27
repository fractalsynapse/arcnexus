import { checkout, storage } from '../../src/host-runtime.js';
import {
  activityTask,
  setup,
  cleanup,
  type Fixture,
} from '../../../db/tests/fixtures/hosted-analyst.js';
import { analyticalDatabase } from '../../../db/tests/fixtures/analyst.js';
import { hostedToolsPlugin } from '../../../host/src/index.js';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { z } from 'zod';

import { Context } from 'cordis';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';
import {
  architecturePlugin,
  projectToolBindings,
  type AgentInspection,
} from '../../../../packages/architecture/src/index.js';
import {
  AppServerConnection,
  AppServerHarness,
  appServerThreadParameters,
  appServerThreadIdentity,
  managedCodexWorker as endpoint,
  type AppServerPort,
} from '../../../../packages/execution/src/app-server.js';
import { LocalMcp } from '../../../../packages/execution/src/mcp.js';
import { withCodexAccount, type CodexAccount } from '../../src/codex-account.js';
import { docker } from '../../src/docker-host-image.js';
import { ManagedWorkers } from '../../src/managed-workers.js';
import { withHostPolicy } from '../../src/host-policy.js';

export const suite = { owner: 'launcher-app', level: 'integration', tags: ['live'] } as const;

const image = process.env.ARCNEXUS_APP_SERVER_HOST_IMAGE;
const executable = process.env.ARCNEXUS_APP_SERVER_EXECUTABLE;
const accountHome = process.env.ARCNEXUS_APP_SERVER_ACCOUNT;
const model = process.env.ARCNEXUS_APP_SERVER_MODEL;
const configured = image && executable && accountHome && model;

const ids = ['first', 'second', 'third'];
interface LiveFixture {
  account: CodexAccount;
  bridge: ManagedWorkers;
  work: string;
  image: string;
  model: string;
}

async function withWorkers(context: TestContext, run: (fixture: LiveFixture) => Promise<void>) {
  assert.ok(configured);
  const work = mkdtempSync(join(tmpdir(), 'arc-app-server-'));
  context.after(() => rmSync(work, { recursive: true, force: true }));
  await withCodexAccount(executable, accountHome, async (account) => {
    assert.equal(await account.mode(), 'chatgpt', 'Sign in once through the launcher first');
    const bridge = new ManagedWorkers(account.connection, accountHome);
    try {
      await run({ account, bridge, work, image, model });
    } finally {
      await bridge.close();
    }
  });
}

test(
  'one managed Codex sign-in serves three confined workers through refresh and cancellation',
  { skip: !configured && 'Use the explicit live App Server qualification environment' },
  (context) =>
    withWorkers(context, async (fixture) => {
      const prepared = await Promise.all(ids.map((id) => prepareWorker(context, fixture, id)));
      await qualifyTurns(
        fixture.account,
        prepared.map((start) => start()),
      );
    }),
);

type Worker = ReturnType<Awaited<ReturnType<typeof prepareWorker>>>;

async function qualifyTurns(account: CodexAccount, workers: Worker[]) {
  const [cancelled, ...continued] = workers;
  assert.ok(cancelled);
  try {
    await Promise.all(
      workers.map(({ entered, reply }) =>
        Promise.race([
          entered,
          reply.then(() => assert.fail('The turn skipped its assigned MCP tool')),
        ]),
      ),
    );
    assert.equal(await account.mode(true), 'chatgpt');
    cancelled.controller.abort(new Error('Cancel one qualification worker'));
    cancelled.release();
    await assert.rejects(cancelled.reply, /Cancel one qualification worker/);
    for (const worker of continued) worker.release();
    for (const { reply, marker } of continued) assert.deepEqual(await reply, { marker });
  } finally {
    for (const worker of workers) {
      worker.controller.abort();
      worker.release();
    }
    await Promise.allSettled(workers.map(({ reply }) => reply));
  }
}

async function prepareWorker(
  context: TestContext,
  { account, bridge, work: parent, image, model }: LiveFixture,
  id: string,
) {
  const { workspace, marker } = fixtureWorkspace(parent, id);
  const { lease, relay } = await registerEnvironment(context, bridge, image, id, workspace);
  const { entered, release, url } = await prepareWorkerTools(context, id, lease.tools);
  const port = assertToolConnection(account.connection, relay, projectNames);
  return () => {
    const controller = new AbortController();
    const reply = new AppServerHarness(port, lease.environment).activate({
      executable: '/usr/local/bin/codex',
      view: qualificationPrompt(
        model,
        'Invoke shell with action index once, then return the exact marker from AGENTS.md.',
      ),
      log: join(workspace, 'transcript.jsonl'),
      signal: controller.signal,
      tools: { url },
    });
    void reply.catch(() => {});
    return { entered, release, reply, marker, controller };
  };
}

function fixtureWorkspace(parent: string, id: string) {
  const workspace = join(parent, id);
  mkdirSync(workspace);
  const marker = randomBytes(24).toString('hex');
  writeFileSync(
    join(workspace, 'AGENTS.md'),
    `Record this exact marker in your final response.\n\n${marker}\n`,
  );
  return { workspace, marker };
}

async function registerEnvironment(
  context: TestContext,
  bridge: ManagedWorkers,
  image: string,
  id: string,
  workspace: string,
  receipt?: { request: string; remote: string },
) {
  const lease = await bridge.allocate(
    id,
    checkout,
    join(storage, id),
    undefined,
    undefined,
    receipt,
  );
  const container = await startExecutor(image, workspace, lease.digest);
  context.after(() => docker('stop', container));
  await docker('exec', container, 'sh', '-c', 'test ! -e ~/.codex/auth.json');
  await lease.attach(container);
  const socket = createConnection(join(lease.control, endpoint.listener));
  context.after(() => socket.destroy());
  const relay = new AppServerConnection(socket, socket);
  await relay.request('worker/ready', {});
  return { lease, relay };
}

function startExecutor(image: string, workspace: string, digest: string) {
  const volume = 'type=bind,src=' + workspace + ',dst=' + checkout + ',readonly';
  const runtime = [
    '--publish',
    '127.0.0.1::' + endpoint.executorPort,
    '--mount',
    volume,
    '--workdir',
    checkout,
  ];
  const executor = [
    'exec-server',
    '--listen',
    'ws://0.0.0.0:' + endpoint.executorPort,
    '--ws-auth',
    'capability-token',
    '--ws-token-sha256',
    digest,
  ];
  const args = [...runtime, '--entrypoint', '/usr/local/bin/codex', image, ...executor];
  return withHostPolicy(async (policy) =>
    (await docker('run', '--rm', '-d', ...policy, ...args)).trim(),
  );
}

async function prepareWorkerTools(context: TestContext, id: string, toolsDirectory: string) {
  let arrived!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => (arrived = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const tools = new LocalMcp(
    async (tool, args) => {
      assert.equal(tool.name, 'shell');
      assert.deepEqual(args, { action: 'index' });
      arrived();
      await released;
      return { worker: id, commands: [] };
    },
    () => {},
  );
  const url = await tools.start(toolsDirectory);
  context.after(() => tools.close());
  return { entered, release, url };
}

const markerSchema = {
  type: 'object',
  properties: { marker: { type: 'string' } },
  required: ['marker'],
  additionalProperties: false,
};
function qualificationPrompt(model: string, input: string): AgentInspection {
  return {
    actor: 'steward',
    component: 'qualification',
    activity: 'proof',
    placeholders: [],
    request: {
      input,
      options: {
        workingDirectory: '/workspace',
        model,
        modelReasoningEffort: 'medium',
        webSearchMode: 'disabled',
        tools: projectToolBindings,
        outputSchema: markerSchema,
      },
    },
  };
}

const projectNames = projectToolBindings.map((tool) => tool.name).sort();
function assertToolConnection(
  server: AppServerPort,
  relay: AppServerPort,
  names: string[],
  threads?: Set<unknown>,
): AppServerPort {
  return {
    subscribe: relay.subscribe.bind(relay),
    async request(method, params) {
      if (method === 'turn/start') {
        threads?.add(params.threadId);
        const inventory = z
          .object({
            data: z.array(z.object({ tools: z.record(z.string(), z.unknown()) })),
            nextCursor: z.string().nullish(),
          })
          .parse(await server.request('mcpServerStatus/list', { threadId: params.threadId }));
        assert.equal(inventory.nextCursor ?? null, null);
        assert.deepEqual(inventory.data.flatMap(({ tools }) => Object.keys(tools)).sort(), names);
      }
      return relay.request(method, params);
    },
  };
}

test(
  'EX-16 managed workers recover their own marker using only shell and data',
  { skip: !configured || !isolatedPostgresUrl || process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const context = await analyticalDatabase(t);
    const { database } = context.isolatedPostgres;
    await withWorkers(t, async (fixture) => {
      const outcomes = await Promise.allSettled(
        ids.map((id) => assignedTurn(t, fixture, context, id)),
      );
      for (const result of outcomes) if (result.status === 'rejected') throw result.reason;
    });
    assert.equal((await database.query('SELECT * FROM arcnexus_analytics.principals')).rowCount, 0);
  },
);

const projectPrompt =
  'Use shell with action bash and exec cat left.txt for the first half. Use data with action sql and exec SELECT component FROM activities for the second. Return both halves concatenated without spaces in marker.';

async function assignedTurn(t: TestContext, fixture: LiveFixture, context: Context, id: string) {
  const f = await setup(t, { paired: true, commands: ['cat'], resources: ['activities'] }, context);
  try {
    const { owner, requests, database } = f;
    const right = randomUUID();
    await database.query(
      "INSERT INTO arcnexus_coordination.runs(project,id,goal_id,goal,active) VALUES ($1,1,'g','fixture',0)",
      [owner.remote],
    );
    await database.query(
      'INSERT INTO arcnexus_coordination.events(project,id,run,content) VALUES ($1,1,1,$2)',
      [owner.remote, JSON.stringify({ nativeStarted: { component: right, activity: 'proof' } })],
    );
    assert.ok(await requests.claim(owner));
    await requests.bind(owner, owner.request, id);
    await projectTurn(t, fixture, f, id, right);
    await requests.settle(owner, owner.request, { kind: 'satisfied' });
  } finally {
    await cleanup(f);
  }
}

async function projectTurn(
  t: TestContext,
  fixture: LiveFixture,
  f: Fixture,
  id: string,
  right: string,
) {
  const { account, bridge, work, image, model } = fixture;
  const workspace = join(work, id);
  mkdirSync(workspace);
  const { lease, relay } = await registerEnvironment(t, bridge, image, id, workspace);
  const threads = new Set<unknown>();
  const port = assertToolConnection(account.connection, relay, projectNames, threads);
  const harness = new AppServerHarness(port, lease.environment, lease.tools);
  const { service, directory, left, task } = await projectEndpoint(f);
  assert.equal(service.inspect(f.selection, task).request.options.model, model);
  const runtime = { worktree: directory, signal: t.signal };
  const transport = {
    executable: '/usr/local/bin/codex',
    log: join(workspace, 'transcript.jsonl'),
  };
  await service.withTurns(harness, runtime, async (run) => {
    const marker = left + right;
    await initialTurn(run, f.selection, task, transport, marker);
    await narrowedTurn(run, task, transport, marker);
  });
  assert.equal(threads.size, 1);
}

type Run = import('../../../../packages/execution/src/index.js').ProjectTurn;
async function initialTurn(
  run: Run,
  selection: Parameters<Run>[0],
  task: Parameters<Run>[1],
  transport: Parameters<Run>[2],
  marker: string,
) {
  const calls = new Set<string>();
  const result = await run(selection, task, transport, (name, _, event) => {
    if (event?.phase === 'completed') calls.add(name);
  });
  assert.deepEqual(result, { marker });
  assert.ok(calls.has('shell') && calls.has('data'));
}

async function narrowedTurn(
  run: Run,
  task: Parameters<Run>[1],
  transport: Parameters<Run>[2],
  marker: string,
) {
  const assignment =
    'The previous activity is complete. Call index once on each of shell and data now. If both lists of parsers are empty, return your previous marker with the suffix -empty.';
  const observed = new Set<string>();
  const result = await run(
    { component: 'beta', activity: 'documentation' },
    { ...task, assignment },
    transport,
    (name, _, event) => {
      if (!['shell', 'data'].includes(name) || event?.phase !== 'completed') return;
      const response = z
        .object({ content: z.array(z.object({ text: z.string() })) })
        .parse(event.result);
      assert.deepEqual(JSON.parse(response.content[1]!.text).parsers, []);
      observed.add(name);
    },
  );
  assert.deepEqual(result, { marker: marker + '-empty' });
  assert.deepEqual([...observed].sort(), ['data', 'shell']);
}

/** Only the tool snapshot holds the first marker. The model workspace cannot read it directly. */
async function projectEndpoint({ owner, host, selection }: Fixture) {
  const directory = selection.authority.source.root;
  const left = randomUUID();
  writeFileSync(join(directory, 'left.txt'), left);
  const context = new Context();
  await context.use(architecturePlugin);
  await context.use(hostedToolsPlugin(host, { ...owner, directory }));
  const task = { ...activityTask(owner.request, projectPrompt), outputSchema: markerSchema };
  return { service: context.hostedTools, task, directory, left };
}

test(
  'EX-45 real managed thread restores a private endpoint after account process replacement without inference',
  { skip: !configured },
  async (t) => {
    const receipt = { remote: 'continuity-probe', request: randomUUID() };
    const key = randomBytes(32).toString('hex');
    let expected: string | undefined;
    for (const id of ['first', 'replacement']) {
      await withWorkers(t, async ({ account, bridge, work, image, model }) => {
        const { workspace, marker } = fixtureWorkspace(work, id);
        const { lease, relay } = await registerEnvironment(
          t,
          bridge,
          image,
          id,
          workspace,
          receipt,
        );
        expected = await restoredMarker({ lease, relay }, account, model, marker, key, expected);
      });
    }
  },
);

async function restoredMarker(
  { lease, relay }: Awaited<ReturnType<typeof registerEnvironment>>,
  account: CodexAccount,
  model: string,
  marker: string,
  key: string,
  expected?: string,
) {
  const tools = new LocalMcp(
    async () => ({ marker }),
    () => {},
  );
  try {
    const url = await tools.start(lease.tools);
    const result = await relay.request('thread/start', {
      ...appServerThreadParameters(lease.environment, checkout, model, 'disabled', url),
      continuity: { key, expected },
    });
    const threadId = appServerThreadIdentity.parse(result).thread.id;
    if (expected) assert.equal(threadId, expected);
    await confirmMarker(account, threadId, marker);
    await relay.request('thread/unsubscribe', { threadId });
    return threadId;
  } finally {
    await tools.close();
  }
}

async function confirmMarker(account: CodexAccount, threadId: string, marker: string) {
  const proof = await account.connection.request('mcpServer/tool/call', {
    threadId,
    server: 'arcnexus',
    tool: 'service',
    arguments: { action: 'index' },
  });
  assert(JSON.stringify(proof).includes(marker));
}
