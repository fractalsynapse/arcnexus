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
import { reader } from '../fixtures/analyst.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';

export const suite = {
  owner: 'db-app',
  level: 'integration',
  tags: ['postgresql', 'native'],
} as const;

test(
  'EX-16 project MCP executes native Bash and restricted PostgreSQL under one grant',
  { skip: !isolatedPostgresUrl || process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { model, events } = await activate(t);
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
  },
);

function projectGrant() {
  const bash = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const commands = ['rg', 'node', 'npm test'];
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
  const { context, client } = await reader(t);
  await context.use(shellPlugin);
  await context.use(dataPlugin(() => true));
  const workspace = exportSource(t);
  const events: CommandObservation[] = [];
  const runtime = {
    workspace,
    signal: t.signal,
    scope: { principal: 'reviewer', project: 'a' },
    client,
  };
  const host = await nativeProjectTools(
    context,
    projectGrant(),
    { ...runtime, checks: checkRuntime(t, events) },
    () => {},
  );
  const model = new McpClient({ name: 'project', version: '1' });
  t.after(async () => {
    await model.close();
    await host.close();
  });
  await model.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  return { model, events };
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
