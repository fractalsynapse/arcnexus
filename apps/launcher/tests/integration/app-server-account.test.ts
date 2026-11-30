import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { z } from 'zod';
import type { AgentInspection } from '../../../../packages/architecture/src/index.js';
import {
  AppServerHarness,
  type AppServerPort,
} from '../../../../packages/execution/src/app-server.js';
import { LocalMcp } from '../../../../packages/execution/src/mcp.js';
import { withCodexAccount, type CodexAccount } from '../../src/codex-account.js';
import { docker } from '../../src/docker-host-image.js';
import { withHostPolicy } from '../../src/host-policy.js';

export const suite = { owner: 'launcher-app', level: 'integration', tags: ['live'] } as const;

const image = process.env.ARCNEXUS_APP_SERVER_HOST_IMAGE;
const executable = process.env.ARCNEXUS_APP_SERVER_EXECUTABLE;
const accountHome = process.env.ARCNEXUS_APP_SERVER_ACCOUNT;
const model = process.env.ARCNEXUS_APP_SERVER_MODEL;
const configured = image && executable && accountHome && model;

test(
  'one managed Codex sign-in serves three confined workers through refresh and cancellation',
  {
    skip: !configured && 'Use the explicit live App Server qualification environment',
  },
  async (context) => {
    assert.ok(configured);
    const work = mkdtempSync(join(tmpdir(), 'arc-app-server-'));
    context.after(() => rmSync(work, { recursive: true, force: true }));
    await withCodexAccount(executable, accountHome, async (account) => {
      assert.equal(await account.mode(), 'chatgpt', 'Sign in once through the launcher first');
      const prepared = await Promise.all(
        ['first', 'second', 'third'].map((id) =>
          prepareWorker(context, account.connection, work, id, image, model),
        ),
      );
      await qualifyTurns(
        account,
        prepared.map((start) => start()),
      );
    });
  },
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
  server: AppServerPort,
  parent: string,
  id: string,
  image: string,
  model: string,
) {
  const workspace = join(parent, id);
  mkdirSync(workspace);
  const marker = randomBytes(24).toString('hex');
  writeFileSync(
    join(workspace, 'AGENTS.md'),
    `Record this exact marker in your final response.\n\n${marker}\n`,
  );
  await registerEnvironment(context, server, image, id, workspace);
  const { entered, release, binding, url } = await prepareWorkerTools(context, id);
  return () => {
    const controller = new AbortController();
    const reply = new AppServerHarness(assertToolConnection(server, binding.name), id).activate({
      executable: '/usr/local/bin/codex',
      view: qualificationPrompt(model, binding),
      log: join(workspace, 'transcript.jsonl'),
      signal: controller.signal,
      tools: { url },
    });
    void reply.catch(() => {});
    return { entered, release, reply, marker, controller };
  };
}

async function registerEnvironment(
  context: TestContext,
  server: AppServerPort,
  image: string,
  id: string,
  workspace: string,
) {
  const token = randomBytes(32).toString('base64url');
  const digest = createHash('sha256').update(token).digest('hex');
  const container = await startExecutor(image, workspace, digest);
  context.after(() => docker('stop', container));
  await docker('exec', container, 'sh', '-c', 'test ! -e ~/.codex/auth.json');
  const port = (await docker('port', container, '8765/tcp')).trim();
  assert.match(port, /^127\.0\.0\.1:\d+$/);
  await server.request('environment/add', {
    environmentId: id,
    execServerUrl: 'ws://' + port,
    authBearerToken: token,
  });
  const { cwd } = z
    .object({ cwd: z.string() })
    .parse(await server.request('environment/info', { environmentId: id }));
  assert.equal(cwd, 'file:///workspace');
}

function startExecutor(image: string, workspace: string, digest: string) {
  const volume = 'type=bind,src=' + workspace + ',dst=/workspace,readonly';
  const runtime = ['--publish', '127.0.0.1::8765', '--mount', volume, '--workdir', '/workspace'];
  const executor = [
    'exec-server',
    '--listen',
    'ws://0.0.0.0:8765',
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

async function prepareWorkerTools(context: TestContext, id: string) {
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
  const url = await tools.start();
  context.after(() => tools.close());
  return { entered, release, binding, url };
}

function qualificationPrompt(model: string, tool: Binding): AgentInspection {
  return {
    actor: 'steward',
    component: 'qualification',
    activity: 'proof',
    placeholders: [],
    request: {
      input: 'Invoke your available proof tool once, then return the exact marker from AGENTS.md.',
      options: {
        workingDirectory: '/workspace',
        model,
        modelReasoningEffort: 'medium',
        webSearchMode: 'disabled',
        tools: [tool],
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

function assertToolConnection(server: AppServerPort, tool: string): AppServerPort {
  return {
    subscribe: server.subscribe.bind(server),
    async request(method, params) {
      if (method === 'turn/start') {
        const inventory = z
          .object({
            data: z.array(z.object({ tools: z.record(z.string(), z.unknown()) })),
            nextCursor: z.string().nullish(),
          })
          .parse(await server.request('mcpServerStatus/list', { threadId: params.threadId }));
        assert.equal(inventory.nextCursor ?? null, null);
        assert.deepEqual(
          inventory.data.flatMap(({ tools }) => Object.keys(tools)),
          [tool],
        );
      }
      return server.request(method, params);
    },
  };
}
