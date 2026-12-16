import { Context } from 'cordis';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolveCapabilities } from '../../../../packages/architecture/src/index.js';
import { shellPlugin } from '../../../../packages/shell/src/index.js';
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
  await context.use(dataPlugin(() => allowed));
  return context;
}

test(
  'EX-16 project MCP executes native Bash and restricted PostgreSQL under one grant',
  postgres,
  async (t) => {
    const { model, events, host } = await activate(t);
    try {
      const shell = await model.callTool({
        name: 'shell',
        arguments: { action: 'bash', exec: 'rg retained file' },
      });
      assert.deepEqual(shell.content, [
        { type: 'text', text: JSON.stringify({ status: 0, stdout: 'retained\n', stderr: '' }) },
      ]);
      const tested = await model.callTool({
        name: 'shell',
        arguments: { action: 'bash', exec: 'npm test | rg ^verified$' },
      });
      assert.deepEqual(tested.content, [
        { type: 'text', text: JSON.stringify({ status: 0, stdout: 'verified\n', stderr: '' }) },
      ]);
      assert.equal(events.length, 1);
      assert.equal(events[0]!.command, 'npm test');
      assert.equal(events[0]!.status, 0);
      const data = await model.callTool({
        name: 'data',
        arguments: { action: 'sql', exec: 'SELECT count(*) AS attempts FROM activities' },
      });
      assert.deepEqual(data.content, [{ type: 'text', text: '[{"attempts":"0"}]' }]);
    } finally {
      await host.close();
    }
  },
);

function projectGrant() {
  const bash = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const commands = ['rg', 'npm test'];
  return resolveCapabilities(
    {
      environments: { linux: { bash, commands, scripts: [] } },
      groups: {},
      resources: ['activities'],
    },
    {
      environment: 'linux',
      shell: { commands },
      data: { resources: ['activities'] },
      verification: ['npm test'],
    },
    'test',
  );
}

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
  const host = await nativeProjectTools(
    context,
    projectGrant(),
    { ...runtime, checks: checkRuntime(t, events) },
    () => {},
  );
  const model = new McpClient({ name: 'project', version: '1' });
  context.isolatedPostgres.beforeDrop(() => model.close());
  try {
    await model.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
    return { model, events, host };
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
    const grant = projectGrant();
    const host = await nativeProjectTools(
      context,
      { ...grant, resources: [], shell: { ...grant.shell, commands: [], verification: [] } },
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
        assert.deepEqual(JSON.parse((reply.content as { text: string }[])[0]!.text).parsers, []);
      }
    } finally {
      await client.close();
      await host.close();
    }
  },
);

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
      nativeProjectTools(context, projectGrant(), { ...runtime, signal }, () => {});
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
    nativeProjectTools(context, projectGrant(), runtime, () => {}),
    /authority/,
  );
  assert.deepEqual(
    (await database.query('SELECT role_id FROM arcnexus_analytics.principals')).rows,
    [],
  );
});
