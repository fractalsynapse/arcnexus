import { nativeActivity } from '../../../../packages/architecture/tests/fixtures/activity.js';
import { Context } from 'cordis';

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { shellPlugin } from '../../../../packages/shell/src/index.js';
import { servicePlugin } from '../../../../packages/service/src/index.js';
import {
  nativeProjectTools,
  type CommandObservation,
} from '../../../../packages/execution/src/index.js';
import assert from 'node:assert/strict';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import test from 'node:test';
import { analyticalDatabase } from '../fixtures/analyst.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'native'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
const postgres = { skip: native.skip || !isolatedPostgresUrl };

async function projectContext(context: Context, allowed = true) {
  await context.use(shellPlugin);
  await context.use(servicePlugin);
  await context.use(dataPlugin(() => allowed));
  return context;
}

test(
  'EX-16 project MCP executes native Bash and restricted PostgreSQL under one grant',
  postgres,
  async (t) => {
    const { model, events, host } = await activate(t);
    try {
      for (const [exec, stdout] of [
        ['rg retained file', 'retained\n'],
        ['npm test | rg ^verified$', 'verified\n'],
      ]) {
        const reply = await model.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
        assert.deepEqual((reply.content as unknown[]).slice(1), [
          { type: 'text', text: JSON.stringify({ status: 0, stdout, stderr: '' }) },
        ]);
      }
      assert.equal(events.length, 1);
      assert.equal(events[0]!.command, 'npm test');
      assert.equal(events[0]!.status, 0);
      const data = await model.callTool({
        name: 'data',
        arguments: { action: 'sql', exec: 'SELECT count(*) AS attempts FROM activities' },
      });
      assert.deepEqual((data.content as unknown[]).slice(1), [
        { type: 'text', text: '[{"attempts":"0"}]' },
      ]);
    } finally {
      await host.close();
    }
  },
);

async function activate(t: import('node:test').TestContext) {
  const context = await projectContext(await analyticalDatabase(t));
  const workspace = exportSource(t);
  const events: CommandObservation[] = [];
  const runtime = {
    workspace,
    signal: t.signal,
    scope: { principal: 'reviewer', project: 'a' },
    openAnalyst: context.databaseSetup.openAnalyst,
  };
  const nested: { parentCall?: string; call: string; result?: unknown }[] = [];
  const host = await nativeProjectTools(
    context,
    projectGrant(t),
    { ...runtime, checks: checkRuntime(t, events) },
    (name, _error, event) => {
      if (event && (name === 'data' || name === 'shell')) nested.push(event);
    },
  );
  const model = new McpClient({ name: 'project', version: '1' });
  context.isolatedPostgres.beforeDrop(() => model.close());
  try {
    await model.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
    return { model, events, host, nested };
  } catch (error) {
    await host.close();
    throw error;
  }
}

function checkRuntime(t: import('node:test').TestContext, events: CommandObservation[]) {
  const root = mkdtempSync(join(tmpdir(), 'arc-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    log: () => join(root, String(events.length)),
    inputs: () => ({
      source: 'snapshot',
      authority: 'capture',
      dependencies: 'none',
      runtime: 'linux',
      parser: 'bash',
      scripts: 'none',
      services: 'none',
    }),
    retain: (event: CommandObservation) => events.push(event),
  };
}

function exportSource(t: import('node:test').TestContext) {
  const workspace = mkdtempSync(join(tmpdir(), 'arc-mcp-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  writeFileSync(join(workspace, 'file'), 'retained');
  writeFileSync(
    join(workspace, 'package.json'),
    JSON.stringify({ name: 'fixture', scripts: { test: 'echo verified' } }),
  );
  return workspace;
}

test(
  'DATA-2 empty native authority needs no SQL login and exposes no parser',
  native,
  async (t) => {
    const context = await projectContext(new Context());

    const host = await nativeProjectTools(
      context,
      nativeActivity(t, { commands: [] }),
      {
        workspace: exportSource(t),
        signal: t.signal,
        scope: { project: 'a', principal: 'reviewer' },
      },
      () => {},
    );
    const client = new McpClient({ name: 'empty', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
      for (const name of ['data', 'shell']) {
        const reply = await client.callTool({ name, arguments: { action: 'index' } });
        assert.deepEqual(JSON.parse((reply.content as { text: string }[])[1]!.text).parsers, []);
      }
    } finally {
      await client.close();
      await host.close();
    }
  },
);

async function drainingReader(t: import('node:test').TestContext) {
  const context = await projectContext(await analyticalDatabase(t));
  const controller = new AbortController();
  const lease = await context.databaseSetup.openAnalyst('a', ['activities']);
  const close = t.mock.method(lease, 'close');
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const runtime = {
    workspace: exportSource(t),
    scope: { project: 'a', principal: 'reviewer' },
    openAnalyst: async () => lease,
    checks: checkRuntime(t, []),
    signal: controller.signal,
    validate: async () => {
      entered();
      await pending;
    },
  };
  const host = await nativeProjectTools(context, projectGrant(t), runtime, () => {});
  const client = new McpClient({ name: 'draining', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  return { client, host, controller, close, started, release };
}

test('DATA-2 cancellation retires the reader during endpoint drain', postgres, async (t) => {
  const { client, host, controller, close, started, release } = await drainingReader(t);
  const request = client
    .callTool({
      name: 'data',
      arguments: { action: 'sql', exec: 'SELECT count(*) FROM activities' },
    })
    .catch((error: unknown) => error);
  try {
    await Promise.race([
      started,
      request.then((result) => {
        if (result instanceof Error) throw result;
        assert.fail('MCP request completed before validation: ' + JSON.stringify(result));
      }),
    ]);
    void host.close().catch(() => undefined);
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(close.mock.callCount(), 1);
  } finally {
    release();
    await Promise.all([host.close(), request, client.close()]);
  }
  assert.equal(close.mock.callCount(), 1);
});

test(
  'DATA-2 native cancellation and failed startup retire only their own analyst login',
  postgres,
  async (t) => {
    const context = await projectContext(await analyticalDatabase(t));
    const { database } = context.isolatedPostgres;
    const roles = async () =>
      (await database.query('SELECT role_id FROM arcnexus_analytics.principals')).rows;
    const controller = new AbortController();
    const runtime = {
      workspace: exportSource(t),
      scope: { project: 'a', principal: 'reviewer' },
      openAnalyst: context.databaseSetup.openAnalyst,
      checks: checkRuntime(t, []),
    };
    const bind = (signal: AbortSignal) =>
      nativeProjectTools(context, projectGrant(t), { ...runtime, signal }, () => {});
    const [first, second] = await Promise.all([bind(controller.signal), bind(t.signal)]);
    try {
      assert.equal((await roles()).length, 2);
      await assert.rejects(second.start(runtime.workspace, '/invalid'));
      assert.equal((await roles()).length, 1);
      await first.start();
      controller.abort();
      await first.close();
      assert.deepEqual(await roles(), []);
      await assert.rejects(first.start(), /closed|abort/i);
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  },
);

test('DATA-2 refused admission leaves no analytical principal', postgres, async (t) => {
  const context = await projectContext(await analyticalDatabase(t), false);
  const { database } = context.isolatedPostgres;
  const runtime = {
    workspace: exportSource(t),
    signal: t.signal,
    scope: { project: 'a', principal: 'reviewer' },
    openAnalyst: context.databaseSetup.openAnalyst,
    checks: checkRuntime(t, []),
  };
  await assert.rejects(
    nativeProjectTools(context, projectGrant(t), runtime, () => {}),
    /authority/,
  );
  assert.deepEqual(
    (await database.query('SELECT role_id FROM arcnexus_analytics.principals')).rows,
    [],
  );
});

function projectGrant(t: import('node:test').TestContext) {
  return nativeActivity(t, {
    commands: ['rg', 'npm test', 'arc-sql', 'jq', 'bash', 'cat'],
    resources: ['activities'],
    verification: ['npm test'],
  });
}

test(
  'EX-16 disposable programs query the same scoped Data endpoint and retain full rows',
  postgres,
  async (t) => {
    const { model, host, nested } = await activate(t);
    const run = (exec: string) =>
      model.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
    try {
      const result = await run(`cat > "$TMPDIR/read" <<'SCRIPT'
set -euo pipefail
arc-sql --stdin <<'SQL' | jq -r '.[0].attempts'
WITH a AS (SELECT * FROM activities) SELECT count(*)::text AS attempts FROM a
SQL
arc-sql 'SELECT array_agg(1), array_agg(2)' | jq -r '.[0] | .array_agg[0], .array_agg_2[0]'
SCRIPT
bash "$TMPDIR/read"`);
      assert.deepEqual((result.content as unknown[]).slice(1), [
        { type: 'text', text: JSON.stringify({ status: 0, stdout: '0\n1\n2\n', stderr: '' }) },
      ]);
      assert.equal(nested.length, 6);
      for (const event of nested.slice(1, -1)) assert.equal(event.parentCall, nested[0]!.call);
      assert.deepEqual(nested[2]!.result, {
        content: [{ type: 'text', text: '[{"attempts":"0"}]' }],
      });
      await verifyEvidence(run, result.content);
      assert.ok((await run("arc-sql 'DELETE FROM activities'")).isError);
      assert.ok((await run("arc-sql 'SELECT * FROM observations'")).isError);
      assert.ok((await run('cat "$TMPDIR/read"')).isError);
      await verifyDiscovery(run);
    } finally {
      await host.close();
    }
  },
);

type Run = (exec: string) => ReturnType<McpClient['callTool']>;
async function verifyEvidence(run: Run, content: unknown) {
  const [header, payload] = content as { text: string }[];
  const { readOnlyBashPath: file } = JSON.parse(header!.text);
  assert.match(file, /^\/arc-results\/[a-f0-9-]+$/);
  const copy = await run('cat ' + file);
  assert.equal(JSON.parse((copy.content as { text: string }[])[1]!.text).stdout, payload!.text);
  assert.ok((await run('cat file > ' + file)).isError);
}
async function verifyDiscovery(run: Run) {
  const help = await run('arc-sql --help');
  const [, { text }] = help.content as [unknown, { text: string }];
  const { stdout } = JSON.parse(text);
  assert.match(stdout, /set -euo pipefail/);
  const example = stdout.slice(stdout.indexOf('bash <<'));
  const checked = await run(example);
  assert.ok(!checked.isError, JSON.stringify(checked.content));
  assert.match(JSON.stringify((await run('arc-sql --index')).content), /activities/);
  assert.match(
    JSON.stringify((await run('arc-sql --describe activities')).content),
    /finished_sequence/,
  );
  assert.ok((await run('arc-sql --describe observations')).isError);
}
