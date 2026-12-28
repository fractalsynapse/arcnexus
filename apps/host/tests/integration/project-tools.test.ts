import { qualityScopePrefix } from '../../../../packages/foundation/src/index.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommandObservation } from '../../../../packages/execution/src/index.js';
import { applicableCommand } from '../../../../packages/verification/src/index.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  activityTask,
  setup,
  cleanup,
  type Fixture,
} from '../../../db/tests/fixtures/hosted-analyst.js';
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
      const { endpoint, directory, events, bind, drift, phases, gate } = await activate(
        f,
        t.signal,
      );
      const model = new Client({ name: 'host', version: '1' });
      try {
        await model.connect(new StreamableHTTPClientTransport(new URL(await endpoint.start())));
        await inspect(model, f);
        await analyticalOutcomes(model, phases);
        await verify(model, directory, events);
        await verifyGate(gate, directory, events);
        await verifyInventory(model, f, events);
        drift();
        await verifyDrift(model, events);
        await assert.rejects(bind(join(directory, 'other')), /Compose worktree/);
        await requests.recover(owner, () => true);
        await verifyRevocation(model);
        await assert.rejects(gate(), /claim/);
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
  const phases: string[] = [];
  const task = activityTask(owner.request, 'Check access');
  const bind = (worktree: string) => {
    const stack = { worktree, config, note: () => assert.fail(), artifact: () => assert.fail() };
    const runtime = { task, signal, worktree: directory, checks, stack };
    return context.hostedTools.activate(selection, runtime, (name, _error, event) => {
      if (name === 'data' && event) phases.push(event.phase);
    });
  };
  const gate = () =>
    context.hostedTools.verify(selection, { worktree: directory, checks, signal }, events);
  const endpoint = await bind(directory);
  assert.deepEqual(endpoint.view, context.hostedTools.inspect(selection, task));
  return { endpoint, directory, events, bind, drift, phases, gate };
}

async function verifyRevocation(model: Client) {
  assert.match(JSON.stringify((await bash(model, "arc-sql 'SELECT 1'")).content), /claim/);
  for (const name of ['shell', 'data']) {
    const result = await model.callTool({ name, arguments: { action: 'index' } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /claim/);
  }
}

const activity = {
  commands: ['cat', 'git diff', 'npm test', 'arc-sql'],
  verification: ['npm test'],
  services: ['tests'],
  optionalChecks: [
    { command: 'npm test -- hosted', service: 'tests' },
    { command: 'npm test -- inventory', git: 'inventory' as const },
  ],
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

function bash(model: Client, exec: string) {
  return model.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
}

const inventoryScript = [
  'set -e',
  'test ! -e .git/observation-0',
  'test ! -e .git/objects/info/alternates',
  'test ! -w .git/config',
  'git rev-parse --verify HEAD^{commit}',
  'git config --get remote.origin.url',
  'git ls-files --cached --others --exclude-standard',
].join('\n');

async function verifyInventory(
  model: Client,
  { selection }: Fixture,
  events: CommandObservation[],
) {
  const { root, revision, remote } = selection.authority.source;
  const pkg = { name: 'test', scripts: { test: 'sh verify.sh' } };
  writeFileSync(join(root, 'package.json'), JSON.stringify(pkg));
  writeFileSync(join(root, 'verify.sh'), inventoryScript);
  const check = () => bash(model, 'npm test -- inventory');
  await check();
  const event = events.at(-1)!;
  const log = readFileSync(event.log, 'utf8');
  assert.equal(event.command, 'npm test -- inventory');
  assert.equal(event.status, 0, log);
  for (const value of [revision, remote, 'plan.md', 'verify.sh'])
    assert.ok(log.includes(value), log);
  assert.ok(!log.includes('private'));
  assert.ok(event.inputs.inventory);
  execFileSync('git', ['add', 'verify.sh'], { cwd: root });
  await check();
  const staged = events.at(-1)!;
  assert.equal(staged.status, 0);
  assert.equal(staged.inputs.source, event.inputs.source);
  assert.notEqual(staged.inputs.inventory, event.inputs.inventory);
  assert.equal(applicableCommand(staged, [event]), undefined);
}

async function verifyDrift(model: Client, events: CommandObservation[]) {
  await bash(model, 'npm test -- hosted');
  const last = events.at(-1)!;
  assert.equal(last.command, 'npm test -- hosted');
  assert.equal(last.status, null);
  assert.match(last.diagnostic ?? '', /snapshot changed/);
  assert.equal(applicableCommand(last, events), undefined);
}

async function verify(model: Client, directory: string, events: CommandObservation[]) {
  const pkg = { name: 'test', scripts: { test: 'test ! -e .git && cat plan.md' } };
  writeFileSync(join(directory, 'package.json'), JSON.stringify(pkg));
  for (const value of ['original', 'original', 'changed']) {
    writeFileSync(join(directory, 'plan.md'), value);
    const result = await bash(model, 'git diff --stat && npm test');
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
    ['shell', 'data', 'service'],
  );
  const sql = await model.callTool({
    name: 'data',
    arguments: { action: 'sql', exec: 'SELECT * FROM execution_history' },
  });
  assert.deepEqual((sql.content as unknown[]).slice(1), [{ type: 'text', text: '[]' }]);
  writeFileSync(join(worktree, '.gitignore'), 'private\n');
  writeFileSync(join(worktree, 'private'), 'hidden');
  for (const value of ['first', 'second']) {
    writeFileSync(join(worktree, 'plan.md'), value);
    const result = await bash(model, 'cat plan.md');
    assert.deepEqual((result.content as unknown[]).slice(1), [
      { type: 'text', text: JSON.stringify({ status: 0, stdout: value, stderr: '' }) },
    ]);
  }
  for (const path of ['.git/config', 'private']) {
    const result = await bash(model, 'cat ' + path);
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

test(
  'ARC-25 Host verifies exact approved scripts independently of candidate edits',
  { skip },
  async (t) => {
    const command = 'inspect-project beta';
    const source =
      'const owner: string = process.argv[2]!; console.log(owner); process.exitCode = 1;';
    const scripts = { 'inspect-project': source };
    const f = await setup(t, { commands: ['node', 'true'], verification: [command], scripts });
    try {
      await verifyScript(f, command, t.signal);
    } finally {
      await cleanup(f);
    }
  },
);

async function verifyScript(f: Fixture, command: string, signal: AbortSignal) {
  const root = f.selection.authority.source.root;
  writeFileSync(join(root, '.arc/architecture/scripts/inspect-project.ts'), 'process.exit(0);');
  const { endpoint, events } = await activate(f, signal);
  const model = new Client({ name: 'script', version: '1' });
  try {
    await model.connect(new StreamableHTTPClientTransport(new URL(await endpoint.start())));
    const response = await bash(model, command + ' || true');
    assert.ok(!response.isError, JSON.stringify(response.content));
    assert.deepEqual(JSON.parse((response.content as { text: string }[])[1]!.text), {
      stdout: 'beta\n',
      stderr: '',
      status: 0,
    });
    const refused = await bash(model, 'inspect-project alpha');
    assert.match(JSON.stringify(refused.content), /Arguments differ/);
    assert.equal(events.length, 1);
    const event = events[0]!;
    assert.equal(event.command, command);
    assert.notEqual(event.inputs.scripts, 'none');
    assert.equal(event.status, 1);
    assert.equal(applicableCommand(event, events), undefined);
  } finally {
    await model.close();
    await endpoint.close();
  }
}

test(
  'EX-23 and EX-27 bind suite absence and quality selections to the claimed owner',
  { skip },
  async (t) => {
    const suites = 'npm test -- {owner}';
    const lint = 'npm test -- lint {owner}';
    const f = await setup(t, {
      commands: ['npm test'],
      verification: [suites],
      optionalChecks: [{ command: lint, git: 'inventory' }],
      applicability: { [suites]: 'owner-test-suites', [lint]: 'owner-lint-files' },
    });
    try {
      const { endpoint, directory, events, gate } = await activate(f, t.signal);
      const model = new Client({ name: 'host', version: '1' });
      try {
        await model.connect(new StreamableHTTPClientTransport(new URL(await endpoint.start())));
        await bash(model, 'npm test -- beta');
        await assertMissing(events, gate);
        await qualityChecks(model, directory, events);
      } finally {
        await model.close();
        await endpoint.close();
      }
    } finally {
      await cleanup(f);
    }
  },
);

async function qualityChecks(model: Client, directory: string, events: CommandObservation[]) {
  const pkg = { name: 'test', scripts: { test: 'cat report.txt && true' } };
  writeFileSync(join(directory, 'package.json'), JSON.stringify(pkg));
  const check = async (owner: string, files: string[]) => {
    const selection = { owner, files, operation: 'lint' };
    writeFileSync(
      join(directory, 'report.txt'),
      owner ? qualityScopePrefix + JSON.stringify(selection) : '',
    );
    await bash(model, 'npm test -- lint beta');
    const event = events.at(-1)!;
    assert.equal(event.status, 0, readFileSync(event.log, 'utf8'));
    return event;
  };
  assert.match((await check('', [])).diagnostic ?? '', /Missing/);
  assert.match((await check('alpha', [])).diagnostic ?? '', /binding mismatch/);
  assert.match((await check('beta', ['plan.md'])).diagnostic ?? '', /exceeds/);
  const empty = await check('beta', []);
  assert.match(empty.notApplicable ?? '', /No applicable lint/);
  assert.equal(applicableCommand(empty, events), undefined);
  const files = ['src/beta/unique.ts'];
  const selected = await check('beta', files);
  assert.deepEqual(selected.selection, { owner: 'beta', files, operation: 'lint' });
  assert.equal(applicableCommand(selected, events), selected);
  for (const selection of [undefined, { ...selected.selection!, files: ['plan.md'] }]) {
    assert.equal(applicableCommand(selected, [{ ...selected, selection }]), undefined);
  }
  assert.equal(applicableCommand(empty, [{ ...empty, notApplicable: undefined }]), undefined);
}

async function analyticalOutcomes(client: Client, phases: string[]) {
  const query = (exec: string) =>
    client.callTool({ name: 'data', arguments: { action: 'sql', exec } });
  assert.equal((await query('SELECT * FROM activities')).isError, true);
  assert.equal(phases.at(-1), 'refused');
  const failed = await query('SELECT missing_field FROM execution_history');
  assert.equal(failed.isError, true);
  assert.match(JSON.stringify(failed.content), /missing_field/);
  assert.equal(phases.at(-1), 'failed');
  assert.ok((await bash(client, "arc-sql 'SELECT * FROM activities'")).isError);
  assert.equal(phases.at(-1), 'refused');
  const empty = await bash(client, "arc-sql 'SELECT * FROM execution_history'");
  assert.deepEqual((empty.content as unknown[]).slice(1), [
    { type: 'text', text: JSON.stringify({ status: 0, stdout: '[]\n', stderr: '' }) },
  ]);
  const recovered = await query('SELECT 1 AS status');
  assert.ok(!recovered.isError);
  assert.equal(phases.at(-1), 'completed');
}

async function verifyGate(
  gate: Awaited<ReturnType<typeof activate>>['gate'],
  directory: string,
  events: CommandObservation[],
) {
  const prior = events.at(-1)!;
  const reused = await gate();
  assert.equal(reused.accepted, true);
  assert.deepEqual(reused.checks, [prior]);
  assert.equal(events.length, 3);
  writeFileSync(prior.log, 'modified after observation');
  const replaced = await gate();
  assert.equal(replaced.accepted, true);
  assert.notEqual(replaced.checks[0]!.log, prior.log);
  assert.equal(events.length, 4);
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ name: 'test', scripts: { test: 'exit 1' } }),
  );
  const failed = await gate();
  assert.equal(failed.accepted, false);
  assert.equal(failed.checks[0]?.status, 1);
  assert.equal(events.length, 5);
}

async function assertMissing(
  events: CommandObservation[],
  gate: Awaited<ReturnType<typeof activate>>['gate'],
) {
  const event = events.at(-1)!;
  assert.match(event.notApplicable ?? '', /No test suites for beta/);
  assert.equal(event.status, null);
  assert.equal(applicableCommand(event, events), undefined);
  const missing = await gate();
  assert.equal(missing.accepted, false);
  assert.match(missing.checks[0]?.notApplicable ?? '', /No test suites for beta/);
}
