import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommandObservation } from '../../../../packages/execution/src/index.js';
import { applicableCommand } from '../../../../packages/verification/src/index.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { setup, cleanup, type Fixture } from '../../../db/tests/fixtures/hosted-analyst.js';
import { isolatedPostgresUrl } from '../../../../packages/database/src/index.js';
import * as app from '../../src/index.js';

export const suite = {
  owner: 'host-app',
  level: 'integration',
  tags: ['postgresql', 'native'],
} as const;
const skip = !isolatedPostgresUrl || process.env.ARCNEXUS_NATIVE_TESTS !== '1';

test(
  'EX-16 Host binds Bash and SQL to the same claim and loses both on recovery',
  { skip },
  async (t) => {
    const f = await setup(t, activity);
    try {
      const { requests, owner } = f;
      const { endpoint, directory, events, bind, drift } = await activate(f, t.signal);
      const model = new Client({ name: 'host', version: '1' });
      try {
        await model.connect(new StreamableHTTPClientTransport(new URL(await endpoint.start())));
        await inspect(model, f);
        await verify(model, directory, events);
        drift();
        await verifyDrift(model, events);
        await assert.rejects(bind(join(directory, 'other')), /Compose worktree/);
        await requests.recover(owner, () => true);
        await verifyRevocation(model);
      } finally {
        await model.close();
        await endpoint.close();
      }
    } finally {
      await cleanup(f);
    }
  },
);

async function activate({ owner, requests, host, selection }: Fixture, signal: AbortSignal) {
  const context = new Context();
  await context.use(architecturePlugin);
  await requests.claim(owner);
  await requests.bind(owner, owner.request, 'assigned');
  const directory = selection.authority.source.root;
  await context.use(app.hostedToolsPlugin(host, { ...owner, directory }));
  const { events, checks, drift } = observations(directory);
  const storage = join(directory, '.git');
  const config = { storage, testStackSocket: join(storage, 'absent.sock') };
  const bind = (worktree: string) => {
    const stack = { worktree, config, note: () => assert.fail(), artifact: () => assert.fail() };
    const runtime = { signal, worktree: directory, checks, stack };
    return context.hostedTools.activate(selection, runtime, () => {});
  };
  const endpoint = await bind(directory);
  return { endpoint, directory, events, bind, drift };
}

async function verifyRevocation(model: Client) {
  for (const name of ['shell', 'data']) {
    const result = await model.callTool({ name, arguments: { action: 'index' } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /claim/);
  }
}

const activity = {
  commands: ['cat', 'git diff', 'npm test'],
  verification: ['npm test'],
  services: ['tests'],
  optionalChecks: [{ command: 'npm test -- hosted', service: 'tests' }],
  resources: ['execution_history'],
};

function observations(directory: string) {
  const events: CommandObservation[] = [];
  const inputs = {
    authority: 'untrusted',
    source: 'untrusted',
    runtime: 'host',
    parser: 'bash',
    services: 'none',
    dependencies: 'none',
    scripts: 'none',
  };
  let changeSource = false;
  const checks = {
    inputs: () => inputs,
    log: () => {
      if (changeSource) writeFileSync(join(directory, 'plan.md'), 'drift');
      return join(directory, '.git', 'observation-' + events.length);
    },
    retain: (event: CommandObservation) => events.push(event),
  };
  return {
    events,
    checks,
    drift: () => {
      changeSource = true;
    },
  };
}

async function verifyDrift(model: Client, events: CommandObservation[]) {
  await model.callTool({
    name: 'shell',
    arguments: { action: 'bash', exec: 'npm test -- hosted' },
  });
  const last = events.at(-1)!;
  assert.equal(last.command, 'npm test -- hosted');
  assert.equal(last.status, null);
  assert.match(last.diagnostic ?? '', /snapshot changed/);
  assert.equal(applicableCommand(last, events), undefined);
}

async function verify(model: Client, directory: string, events: CommandObservation[]) {
  const pkg = { name: 'test', scripts: { test: 'cat plan.md' } };
  writeFileSync(join(directory, 'package.json'), JSON.stringify(pkg));
  for (const value of ['original', 'original', 'changed']) {
    writeFileSync(join(directory, 'plan.md'), value);
    const result = await model.callTool({
      name: 'shell',
      arguments: { action: 'bash', exec: 'git diff --stat && npm test' },
    });
    assert.match(JSON.stringify(result.content), /plan\.md/);
    assert.match(JSON.stringify(result.content), new RegExp(value));
  }
  assert.equal(events.length, 3);
  const [first, second, changed] = events;
  assert.notEqual(first!.inputs.authority, 'untrusted');
  assert.equal(applicableCommand(second!, [first!]), first);
  assert.equal(applicableCommand(changed!, [first!, second!]), undefined);
  assert.equal(applicableCommand(changed!, events), changed);
}

async function inspect(model: Client, { selection }: Fixture) {
  const worktree = selection.authority.source.root;
  assert.deepEqual(
    (await model.listTools()).tools.map((tool) => tool.name),
    ['shell', 'data'],
  );
  const bash = (exec: string) =>
    model.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
  const sql = await model.callTool({
    name: 'data',
    arguments: { action: 'sql', exec: 'SELECT * FROM execution_history' },
  });
  assert.deepEqual(sql.content, [{ type: 'text', text: '[]' }]);
  writeFileSync(join(worktree, '.gitignore'), 'private\n');
  writeFileSync(join(worktree, 'private'), 'hidden');
  for (const value of ['first', 'second']) {
    writeFileSync(join(worktree, 'plan.md'), value);
    const result = await bash('cat plan.md');
    assert.deepEqual(result.content, [
      { type: 'text', text: JSON.stringify({ status: 0, stdout: value, stderr: '' }) },
    ]);
  }
  for (const path of ['.git/config', 'private']) {
    const result = await bash('cat ' + path);
    assert.match(JSON.stringify(result.content), /No such file/);
  }
}

test(
  'DATA-2 worker death leaves no reader after recovery of its exact receipt',
  { skip },
  async (t) => {
    const f = await setup(t);
    try {
      const { owner, requests, database } = f;
      await requests.claim(owner);
      await requests.bind(owner, owner.request, 'assigned');
      crash(f);
      const readers = () =>
        database.query('SELECT role_id FROM arcnexus_analytics.principals WHERE receipt=$1', [
          owner.request,
        ]);
      const active = await readers();
      assert.equal(active.rowCount, 1);
      assert.ok(await requests.recover(owner, () => true));
      assert.equal((await readers()).rowCount, 0);
      const roles = await database.query('SELECT FROM pg_roles WHERE oid=$1', [
        active.rows[0].role_id,
      ]);
      assert.equal(roles.rowCount, 0);
    } finally {
      await cleanup(f);
    }
  },
);

function crash(f: Fixture) {
  const { owner, hostURL } = f;
  const { authority, component, activity } = f.selection;
  const assignment = { ...owner, directory: authority.source.root };
  const file = fileURLToPath(new URL('../fixtures/reader-loss.js', import.meta.url));
  const child = spawnSync(process.execPath, [file], {
    input: JSON.stringify({ hostURL, assignment, selection: { component, activity } }),
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
}

test('ARC-25 Host refuses a missing check executable before opening MCP', { skip }, async (t) => {
  const commands = ['absent-arc-executable test'];
  const f = await setup(t, { commands, verification: commands });
  try {
    const admission = activate(f, t.signal).then(({ endpoint }) => endpoint.close());
    await assert.rejects(admission, /Unavailable.*absent-arc-executable/);
  } finally {
    await cleanup(f);
  }
});
