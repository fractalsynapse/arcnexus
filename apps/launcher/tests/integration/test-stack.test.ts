import { textDigest } from '../../../../packages/foundation/src/index.js';
import {
  postgresClient,
  fixtureKey,
} from '../../../../packages/execution/src/postgresql-provider.js';
import { PostgreSQLBroker } from '../../src/postgresql-broker.js';
import { docker } from '../../src/docker-host-image.js';
import { execFileSync } from 'node:child_process';
import { nativeActivity } from '../../../../packages/architecture/tests/fixtures/activity.js';
import { Context } from 'cordis';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { dataPlugin } from '../../../../packages/data/src/index.js';
import { shellPlugin } from '../../../../packages/shell/src/index.js';
import { servicePlugin } from '../../../../packages/service/src/index.js';

import { applicableCommand } from '../../../../packages/verification/src/index.js';
import * as execution from '../../../../packages/execution/src/index.js';
import assert from 'node:assert/strict';
import { watch, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fixtureImages, ComposeScenario } from '../fixtures/test-stack.js';

export const suite = {
  owner: 'launcher-app',
  level: 'integration',
  tags: ['native', 'compose'],
} as const;

test(
  'the provider isolates full Compose stacks and refreshes services after candidate edits',
  {
    skip: !Object.values(fixtureImages).every(Boolean),
  },
  async (t) => {
    const first = new ComposeScenario(t);
    const sibling = new ComposeScenario(t);
    for (const scenario of [first, sibling]) {
      await scenario.broker.listen(scenario.control);
    }
    const initial = await first.check('node probe.cjs');
    assert.equal(initial.status, 0, initial.output);
    assert.match(initial.output, /"db":1,"cache":"PONG","candidate":"first candidate"/);
    const seed = await first.check('redis-cli SET receipt private');
    assert.equal(seed.status, 0, seed.output);
    for (const id of ['status', 'logs']) {
      const result = await first.check('arc-stack ' + id);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /app|cache|db/);
    }
    await refreshedCandidate(first, initial);
    const other = await sibling.check('node probe.cjs');
    assert.equal(other.status, 0, other.output);
    assert.match(other.output, /first candidate/);
    await isolatedState(first, sibling);
    await refusedManifest(first);
    const stopped = await first.check('arc-stack down');
    assert.equal(stopped.status, 0, stopped.output);
    await first.assertStopped();
    assert.equal((await sibling.check('node probe.cjs')).status, 0);
  },
);

/** Refresh keeps this task's Redis data and siblings use independent stores. */
async function isolatedState(first: ComposeScenario, sibling: ComposeScenario) {
  const current = await first.check('redis-cli GET receipt');
  const isolated = await sibling.check('redis-cli GET receipt');
  assert.equal(current.status, 0, current.output);
  assert.equal(isolated.status, 0, isolated.output);
  assert.match(current.output, /^private$/m);
  assert.doesNotMatch(isolated.output, /^private$/m);
}

/** Recreate source-backed services and preserve the invoked command's exact exit. */
async function refreshedCandidate(
  first: ComposeScenario,
  initial: Awaited<ReturnType<ComposeScenario['check']>>,
) {
  first.edit('next candidate');
  const changed = await first.check('node probe.cjs');
  assert.equal(changed.status, 0, changed.output);
  assert.match(changed.output, /next candidate/);
  assert.notEqual(changed.source, initial.source);
  const red = await first.check('node red.cjs');
  assert.equal(red.status, 23, red.output);
}

/** Refuse an unsafe candidate manifest before it changes the running stack. */
async function refusedManifest(first: ComposeScenario) {
  const manifestPath = join(first.worktree, 'compose.yaml');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.services.app.privileged = true;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const refused = await first.check('arc-stack up');
  assert.equal(refused.status, null);
  assert.match(refused.diagnostic ?? '', /privileged/);
}

test(
  'SH-2 scoped Bash manages only its receipt stack and the captured restart service',
  { skip: !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    const task = new ComposeScenario(t);
    await task.broker.listen(task.control);
    const { run, events } = await stackShell(task, t);
    const up = await run('arc-stack up');
    assert.equal(up.status, 0, up.stderr);
    const standalone = await run.client.callTool({
      name: 'service',
      arguments: { action: 'docker', exec: 'ps' },
    });
    assert.ok(standalone.isError, 'An unassigned worker cannot use milestone services');
    const status = await run('arc-stack status');
    assert.match(status.stdout, /cache/);
    assert.notEqual((await run('arc-stack restart db')).status, 0);
    await verifyService(run, events);
    const restart = await run('arc-stack restart');
    assert.equal(restart.status, 0, restart.stderr);
    const down = await run('arc-stack down');
    assert.equal(down.status, 0, down.stderr);
    await task.assertStopped();
  },
);

function stackGrants(t: TestContext, endpoint = false) {
  const commands = [
    'arc-stack up',
    'arc-stack status',
    'arc-stack restart',
    'arc-stack down',
    'arc-stack logs',
    'redis-cli PING',
  ];

  return nativeActivity(t, {
    commands,
    services: ['cache', 'app'],
    diagnostics: endpoint ? { app: [] } : { cache: ['redis-cli PING'] },
    optionalChecks: [{ command: 'redis-cli PING', service: 'cache' }],
    restartService: 'cache',
  });
}

const inputs = {
  source: 'candidate',
  authority: 'approved',
  dependencies: 'none',
  runtime: 'image',
  parser: 'bash',
  scripts: 'none',
  services: 'receipt',
};

async function stackShell(scenario: ComposeScenario, t: TestContext, selected = stackGrants(t)) {
  const { task, storage } = scenario;
  const workspace = mkdtempSync(join(storage, 'public-'));
  const selection = selected;
  const { grants } = selection.authority.inspect(selection.component, selection.activity);
  const events: execution.CommandObservation[] = [];
  const checks = {
    inputs: () => inputs,
    log: () => task.artifact('check.log'),
    retain: (event: execution.CommandObservation) => events.push(event),
  };
  assert.throws(
    () => execution.commandChecks(grants, { ...checks, workspace, signal: t.signal }),
    /Compose/,
  );
  const context = new Context();
  await context.use(shellPlugin);
  await context.use(servicePlugin);
  await context.use(dataPlugin(() => true));
  const scope = { principal: 'worker', project: 'fixture' };
  const runtime = { workspace, signal: t.signal, scope, checks };
  const bind = (extra: Partial<Parameters<typeof execution.nativeProjectTools>[2]>) =>
    execution.nativeProjectTools(context, selection, { ...runtime, ...extra }, () => {});
  await assert.rejects(bind({}), /Compose/);
  const services = new Map([['arc-stack restart', async () => assert.fail()]]);
  await assert.rejects(bind({ stack: task, services }), /Conflicting/);
  const host = await bind({ stack: task });
  return { run: await stackRunner(t, host), events };
}

async function stackRunner(
  t: TestContext,
  host: Awaited<ReturnType<typeof execution.nativeProjectTools>>,
) {
  t.after(() => host.close());
  const client = new Client({ name: 'worker', version: '1' });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
  const run: Awaited<ReturnType<typeof execution.confinedBash>> = async (exec) => {
    const reply = await client.callTool({ name: 'shell', arguments: { action: 'bash', exec } });
    const result = JSON.parse((reply.content as { text: string }[])[1]!.text);
    assert.equal(Boolean(reply.isError), result.status !== 0, JSON.stringify(reply.content));
    return result;
  };
  return Object.assign(run, { client });
}

async function verifyServiceTool(client: Client) {
  const command = async (exec: string) =>
    client.callTool({ name: 'service', arguments: { action: 'docker', exec } });
  for (const exec of [
    'logs db',
    'restart app',
    'exec cache redis-cli FLUSHALL',
    '--project-name other ps',
  ])
    assert.ok((await command(exec)).isError, exec);
  for (const [exec, text] of Object.entries({
    ps: 'cache',
    'logs cache': 'cache',
    'health cache': 'healthy',
    'endpoint cache': 'cache',
    'exec cache redis-cli PING': 'PONG',
    'restart cache': 'cache',
    'rebuild cache': 'cache',
  })) {
    const reply = await command(exec);
    assert.ok(!reply.isError, JSON.stringify(reply.content));
    assert.ok(
      JSON.stringify(reply.content).includes(text),
      exec + ' ' + JSON.stringify(reply.content),
    );
  }
}

async function verifyService(
  run: Awaited<ReturnType<typeof execution.confinedBash>>,
  events: execution.CommandObservation[],
) {
  assert.notEqual((await run('redis-cli PING other')).status, 0);
  assert.equal(events.length, 0);
  const result = await run('redis-cli PING');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PONG/);
  const event = events[0]!;
  assert.equal(event.stack?.service, 'cache');
  assert.equal(event.cwd, '/data');
  assert.ok(event.stack.source);
  assert.ok(event.stack.images.cache);
  assert.equal(applicableCommand(event, events), event);
  for (const change of [{ service: 'db' }, { source: 'other' }, { images: { cache: 'other' } }])
    assert.equal(
      applicableCommand({ ...event, stack: { ...event.stack, ...change } }, events),
      undefined,
    );
  assert.equal(applicableCommand({ ...event, stack: undefined }, events), undefined);
}

test(
  'a cancelled owner check retains the emitted log and environment after broker exit',
  { skip: !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    const fixture = new ComposeScenario(t);
    const { task, broker, control, worktree } = fixture;
    await broker.listen(control);
    writeFileSync(
      join(worktree, 'probe.cjs'),
      "console.log('partial candidate');require('node:net').createServer().listen(0)",
    );
    const cancel = new AbortController();
    const directory = dirname(task.artifact('observer'));
    const watcher = watch(directory, (_, name) => {
      if (!name?.endsWith('command.log')) return;
      const path = join(directory, name);
      if (existsSync(path) && readFileSync(path, 'utf8').includes('partial candidate'))
        cancel.abort(new Error('stop candidate'));
    });
    t.after(() => watcher.close());
    await assert.rejects(fixture.check('node probe.cjs', cancel.signal), /stop candidate/);
    await broker.close();
    assertInterrupted(task);
  },
);

function assertInterrupted(task: ComposeScenario['task']) {
  const record = task
    .observations<{ check?: execution.CheckResult; command?: execution.CommandObservation }>()
    .findLast(({ check }) => check);
  assert.ok(record?.command);
  assert.equal(applicableCommand(record.command, [record.command]), undefined);
  const observation = record.check;
  assert.ok(observation);
  assert.equal(observation.status, null);
  assert.match(observation.diagnostic ?? '', /stop candidate/);
  assert.equal(observation.images?.app, fixtureImages.app);
  assert.ok(observation.source && observation.inputs);
  assert.match(task.journal.readArtifact(observation.log)!.toString(), /partial candidate/);
}

const relay = process.env.ARC_COMPOSE_TCP_IMAGE;
test(
  'SVC-3 two private projects publish independent loopback endpoints without exposing sibling services',
  { skip: !relay || !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    assert(relay);
    const start = async (label: string) => {
      const project = new ComposeScenario(t, undefined, undefined, {
        image: relay,
        targets: { app: [8080] },
      });
      project.edit(label);
      await project.broker.listen(project.control);
      const work = execution.openContribution(linkBranch(project), { id: 'trial', owner: 'beta' });
      const grants = stackGrants(t, true);
      const { run } = await work.run(() => stackShell(project, t, grants), t.signal);
      return { project, client: run.client };
    };
    const [a, b] = await Promise.all([start('left'), start('right')]);
    const left = await discover(a.client),
      right = await discover(b.client);
    assert.notEqual(left, right);
    assert.match(await (await fetch(left)).text(), /left/);
    assert.match(await (await fetch(right)).text(), /right/);
    await a.project.broker.close();
    await a.project.assertStopped();
    assert.match(await (await fetch(right)).text(), /right/);
  },
);

async function discover(client: Client) {
  const reply = await client.callTool({
    name: 'service',
    arguments: { action: 'docker', exec: 'endpoint' },
  });
  assert.ok(!reply.isError, JSON.stringify(reply.content));
  const { stdout } = JSON.parse((reply.content as { text: string }[])[1]!.text);
  const services = JSON.parse(stdout);
  assert.equal(services.length, 1);
  assert.equal(services[0].service, 'app');
  const { ports } = services[0];
  assert.equal(ports.length, 1, stdout);
  assert.equal(ports[0].host, '127.0.0.1');
  assert.equal(ports[0].target, 8080);
  return 'http://127.0.0.1:' + ports[0].port;
}

async function dispatchSiblings(t: TestContext) {
  assert(relay);
  const project = new ComposeScenario(t, undefined, undefined, {
    image: relay,
    targets: { app: [8080] },
  });
  await project.broker.listen(project.control);
  const task = linkBranch(project);
  const grants = stackGrants(t, true);
  const start = async (id: string) => {
    const work = execution.openContribution(task, { id, owner: 'beta' });
    const { run } = await work.run(() => stackShell(project, t, grants), t.signal);
    const url = await discover(run.client);
    const { instance } = (await (await fetch(url)).json()) as { instance: string };
    assert.match(instance, /^[0-9]+$/);
    return { work, run, url, instance };
  };
  const [left, right] = await Promise.all([start('importer'), start('reporter')]);
  return { left, right, project };
}

test(
  'SVC-3 one authenticated Launcher provisions independent databases before sibling activities',
  { skip: !relay || !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    const { left, right, project } = await dispatchSiblings(t);
    const scoped = await right.work.run(() => stackShell(project, t));
    await verifyServiceTool(scoped.run.client);
    assert.notEqual(left.instance, right.instance);
    assert.notEqual(left.url, right.url);
    const cached = await left.work.run(() => project.check('redis-cli SET receipt private'));
    assert.equal(cached.status, 0, cached.output);
    const read = () => project.check('redis-cli GET receipt');
    assert.doesNotMatch((await right.work.run(read)).output, /^private$/m);
    assert.match((await left.work.run(read)).output, /^private$/m);
    await left.work.release(t.signal);
    assert.equal(
      project.task
        .observations<{ developmentServices?: unknown }>()
        .filter((e) => e.developmentServices).length,
      2,
    );
    await assert.rejects(fetch(left.url));
    assert.equal(await discover(right.run.client), right.url);
    await project.broker.close();
    await assert.rejects(fetch(right.url));
  },
);

function sqlAssignment(provider: string, owner: string) {
  return {
    id: crypto.randomUUID(),
    receipt: 'one',
    execution: 'task',
    run: 1,
    owner,
    provider,
    authority: 'catalog',
    runtime: 'runner',
    candidate: 'snapshot',
    activity: 'review',
    check: { command: 'npm test', input: 'source' },
    fixture: crypto.randomUUID(),
    attempt: crypto.randomUUID(),
  };
}

test(
  'EX-41 simultaneous checks use pristine sockets within their own running Compose projects',
  { skip: !relay || !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    const { left, right, project } = await dispatchSiblings(t);
    const { client, server } = await proofBroker(t, project);
    const prepare = async ({ work }: typeof left, name: string) =>
      work.run(async () => {
        const assignment = {
          ...sqlAssignment(client.provider, name),
          milestone: textDigest(work.branch),
        };
        const result = await client.prepare(assignment, t.signal);
        assert.equal(result.socket, server.socketFor(assignment, textDigest(work.branch)));
        return {
          assignment,
          project: await proofProject(assignment, result.socket),
          scope: textDigest(work.branch),
        };
      });
    const [a, b] = await Promise.all([prepare(left, 'one'), prepare(right, 'two')]);
    assert.notEqual(a.project, b.project);
    await assert.rejects(
      left.work.run(() => client.dispose(b.assignment)),
      /Foreign/,
    );
    await left.work.run(() => client.dispose(a.assignment));
    assert.throws(() => server.socketFor(a.assignment, a.scope), /matching/);
    assert.throws(() => server.socketFor(b.assignment, a.scope), /matching/);
    assert.ok(existsSync(server.socketFor(b.assignment, b.scope)));
    await right.work.run(() => client.dispose(b.assignment));
    assert.equal(await discover(left.run.client), left.url);
  },
);

async function proofProject(input: ReturnType<typeof sqlAssignment>, socket: string) {
  assert.ok(existsSync(socket));
  const id = await docker('ps', '-q', '--filter', 'label=arcnexus.fixture=' + fixtureKey(input));
  const metadata = JSON.parse(await docker('inspect', id.trim()))[0];
  const name = metadata.Config.Labels['com.docker.compose.project'];
  assert.match(name, /^arc-[a-f0-9]+$/);
  assert.equal(metadata.HostConfig.NetworkMode, 'none');
  const siblings = await docker(
    'ps',
    '-q',
    '--filter',
    'label=com.docker.compose.project=' + name,
    '--filter',
    'label=com.docker.compose.service=db',
  );
  assert.ok(siblings.trim());
  return name;
}

async function proofBroker(t: TestContext, project: ComposeScenario) {
  const image = fixtureImages.db!;
  const server = new PostgreSQLBroker(
    project.control,
    { request: 'one', postgresqlImage: image },
    undefined,
    project.broker,
  );
  await server.listen(project.control);
  t.after(() => server.close());
  const client = postgresClient(project.control, image);
  return { client, server };
}

function linkBranch(project: ComposeScenario) {
  const { task, worktree } = project;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: worktree, encoding: 'utf8' }).trim();
  git('add', '.');
  git('commit', '-m', 'Test two branches from this accepted task');
  task.branch = git('branch', '--show-current');
  task.issue = '28';
  return task;
}
