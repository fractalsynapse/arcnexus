import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { z } from 'zod';
import { execFileSync } from 'node:child_process';
import { Context } from 'cordis';
import { databaseSetupPlugin } from '../../../db/src/index.js';
import {
  isolatedPostgresPlugin,
  isolatedPostgresUrl,
} from '../../../../packages/database/src/index.js';
import { nativeProjectTools } from '../../../../packages/execution/src/index.js';
import { shellPlugin } from '../../../../packages/shell/src/index.js';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import {
  resolveCapabilities,
  type AgentInspection,
} from '../../../../packages/architecture/src/index.js';
import {
  AppServerConnection,
  AppServerHarness,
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
    const bridge = new ManagedWorkers(account.connection);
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
  const { entered, release, binding, url } = await prepareWorkerTools(context, id, lease.tools);
  const port = assertToolConnection(account.connection, relay, [binding.name]);
  return () => {
    const controller = new AbortController();
    const reply = new AppServerHarness(port, lease.environment).activate({
      executable: '/usr/local/bin/codex',
      view: qualificationPrompt(
        model,
        'Invoke your available proof tool once, then return the exact marker from AGENTS.md.',
        [binding],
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
) {
  const lease = await bridge.allocate(id, '/workspace', '/workspace');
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
  const volume = 'type=bind,src=' + workspace + ',dst=/workspace,readonly';
  const runtime = [
    '--publish',
    '127.0.0.1::' + endpoint.executorPort,
    '--mount',
    volume,
    '--workdir',
    '/workspace',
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

type Binding = AgentInspection['request']['options']['tools'][number];

async function prepareWorkerTools(context: TestContext, id: string, toolsDirectory: string) {
  let arrived!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => (arrived = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const binding: Binding = {
    name: 'proof_' + id,
    handler: 'check',
    description: 'Record the assigned worker arriving at qualification.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  };
  const tools = new LocalMcp(
    [binding],
    async () => {
      arrived();
      await released;
      return 'Recorded';
    },
    () => {},
  );
  const url = await tools.start(toolsDirectory);
  context.after(() => tools.close());
  return { entered, release, binding, url };
}

function qualificationPrompt(model: string, input: string, tools: Binding[]): AgentInspection {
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
        tools,
        outputSchema: {
          type: 'object',
          properties: { marker: { type: 'string' } },
          required: ['marker'],
          additionalProperties: false,
        },
      },
    },
  };
}

function assertToolConnection(
  server: AppServerPort,
  relay: AppServerPort,
  names: string[],
): AppServerPort {
  return {
    subscribe: relay.subscribe.bind(relay),
    async request(method, params) {
      if (method === 'turn/start') {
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
    const context = new Context();
    await context.use(isolatedPostgresPlugin(t));
    const { database } = context.isolatedPostgres;
    await context.use(databaseSetupPlugin(database));
    await context.databaseSetup.migrate();
    await context.use(shellPlugin);
    await context.use(dataPlugin(({ scope }) => scope.project === scope.principal));
    const markers = new Map<string, string>();
    for (const id of ids) {
      const right = randomUUID();
      markers.set(id, right);
      await database.query(
        "INSERT INTO arcnexus_coordination.runs(project,id,goal_id,goal,active) VALUES ($1,1,'g','fixture',0)",
        [id],
      );
      await database.query(
        'INSERT INTO arcnexus_coordination.events(project,id,run,content) VALUES ($1,1,1,$2)',
        [id, JSON.stringify({ nativeStarted: { component: right, activity: 'proof' } })],
      );
    }
    await withWorkers(t, async (fixture) => {
      const outcomes = await Promise.allSettled(
        ids.map((id) => projectTurn(t, fixture, context, id, markers.get(id)!)),
      );
      for (const result of outcomes) if (result.status === 'rejected') throw result.reason;
    });
    assert.equal((await database.query('SELECT * FROM arcnexus_analytics.principals')).rowCount, 0);
  },
);

function projectGrant() {
  const bash = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const commands = ['cat'],
    resources = ['activities'];
  return resolveCapabilities(
    { environments: { linux: { bash, commands, scripts: [] } }, groups: {}, resources },
    { environment: 'linux', shell: { commands }, data: { resources }, verification: [] },
    'qualification',
  );
}

const projectPrompt =
  'Use shell with action bash and exec cat left.txt for the first half. Use data with action sql and exec SELECT component FROM activities for the second. Return both halves concatenated without spaces in marker.';

async function projectTurn(
  t: TestContext,
  fixture: LiveFixture,
  context: Context,
  id: string,
  right: string,
) {
  const { account, bridge, work, image, model } = fixture;
  const { workspace, left, tools, calls } = await projectEndpoint(t, context, work, id);
  try {
    const { lease, relay } = await registerEnvironment(t, bridge, image, id, workspace);
    const port = assertToolConnection(account.connection, relay, ['data', 'shell']);
    const url = await tools.start(lease.tools);
    const result = await new AppServerHarness(port, lease.environment).activate({
      executable: '/usr/local/bin/codex',
      view: qualificationPrompt(model, projectPrompt, []),
      log: join(workspace, 'transcript.jsonl'),
      signal: t.signal,
      tools: { url },
    });
    assert.deepEqual(result, { marker: left + right });
    assert.ok(calls.has('shell') && calls.has('data'));
  } finally {
    await tools.close();
  }
}

/** Only the tool snapshot holds the first marker. The model workspace cannot read it directly. */
async function projectEndpoint(t: TestContext, context: Context, work: string, id: string) {
  const workspace = join(work, id),
    snapshot = join(work, id + '-snapshot');
  mkdirSync(workspace);
  mkdirSync(snapshot);
  const left = randomUUID();
  writeFileSync(join(snapshot, 'left.txt'), left);
  const calls = new Set<string>();
  const runtime = {
    workspace: snapshot,
    signal: t.signal,
    scope: { project: id, principal: id },
    openAnalyst: context.databaseSetup.openAnalyst,
  };
  const tools = await nativeProjectTools(context, projectGrant(), runtime, (name, _, event) => {
    if (event?.phase === 'completed') calls.add(name);
  });
  return { workspace, left, tools, calls };
}
