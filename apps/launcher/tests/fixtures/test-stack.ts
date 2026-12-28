import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { nativeActivity } from '../../../../packages/architecture/tests/fixtures/activity.js';
import { Coordination } from '../../../../packages/coordination/src/index.js';
import { HostTask, stackCommands } from '../../../../packages/execution/src/index.js';
import { testStackSocketName } from '../../../../packages/execution/src/test-stack-protocol.js';
import { TestStackRuntime } from '../../src/test-stack-runtime.js';
import { TestStackBroker } from '../../src/test-stack-broker.js';
import { docker } from '../../src/docker-host-image.js';
import type { TestStackConfig } from '../../src/test-stack-compose.js';

const body = 'A test stack must follow the current candidate.';
const owner = 'beta';
const activity = 'maintenance';

const fetchProbe = [
  'fetch("http://app:8080").then(async response => {',
  'const value = await response.json();',
  'if (!response.ok || value.db !== 1 || value.cache !== "PONG") throw Error(JSON.stringify(value));',
  'console.log(JSON.stringify(value));',
  '}).catch(error => { console.error(error); process.exitCode = 1; });',
].join('');

const app = [
  'const {createServer} = require("node:http");',
  'const {connect} = require("node:net");',
  'const {Client} = require("/app/node_modules/pg");',
  'const {readFileSync} = require("node:fs");',
  'async function cache() { return new Promise((resolve, reject) => {',
  'const client = connect({host:"cache",port:6379}, () => client.write("PING\\r\\n"));',
  'client.once("error", reject);',
  'client.once("data", data => {client.end(); resolve(String(data).trim().slice(1));});',
  '}); }',
  'async function database() {',
  'const client = new Client({connectionString:"postgresql://stack:stack@db/stack"});',
  'await client.connect();',
  'try { return (await client.query("select 1 AS value, system_identifier::text AS instance FROM pg_control_system()" )).rows[0]; }',
  'finally { await client.end(); } }',
  'createServer(async (_request, reply) => {',
  'try { const record=await database();reply.end(JSON.stringify({ db: record.value, cache: await cache(),',
  'candidate: readFileSync("/candidate/message.txt","utf8"), instance:record.instance })); }',
  'catch (error) {reply.statusCode=500; reply.end(JSON.stringify({error:String(error)}));}',
  '}).listen(8080,"0.0.0.0");',
].join('\n');

export const fixtureImages = {
  db: process.env.ARC_COMPOSE_POSTGRES_IMAGE,
  cache: process.env.ARC_COMPOSE_REDIS_IMAGE,
  app: process.env.ARC_COMPOSE_APP_IMAGE,
};

/** Describe the complete test app and its two real service dependencies. */
function fixtureManifest() {
  return {
    'x-verification-database': 'db',
    services: {
      db: {
        image: 'db',
        user: '999:999',
        environment: { POSTGRES_USER: 'stack', POSTGRES_DB: 'stack', POSTGRES_PASSWORD: 'stack' },
        healthcheck: {
          interval: '1s',
          test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'stack'],
        },
      },
      cache: {
        image: 'cache',
        user: '999:1000',
        working_dir: '/data',
        healthcheck: { interval: '1s', test: ['CMD', 'redis-cli', 'ping'] },
      },
      app: candidateApplication(),
    },
  };
}

/** Start actual candidate code and verify both dependencies from the application. */
function candidateApplication() {
  return {
    image: 'app',
    user: '1000:1000',
    working_dir: '/candidate',
    entrypoint: ['node'],
    command: ['/candidate/server.cjs'],
    volumes: [{ type: 'bind', source: '.', target: '/candidate', read_only: true }],
    depends_on: { db: { condition: 'service_healthy' }, cache: { condition: 'service_healthy' } },
    healthcheck: {
      interval: '1s',
      test: [
        'CMD',
        'node',
        '-e',
        'fetch("http://127.0.0.1:8080").then(r => {if (!r.ok) process.exitCode=1;}, () => process.exitCode=1)',
      ],
    },
  };
}

/** A committed candidate and an actual provider lease with no platform authority or credentials. */
export class ComposeScenario {
  readonly directory = mkdtempSync(join(tmpdir(), 'arc-compose-'));
  readonly project = 'arc-test-' + randomUUID();
  readonly worktree: string;
  readonly control = join(this.directory, 'control');
  readonly storage = join(this.directory, 'state');
  readonly signal = new AbortController().signal;
  readonly broker: TestStackBroker;
  readonly task: HostTask;

  /** Open a fresh journal and reserve a socket and network namespace for this fixture. */
  constructor(
    t: TestContext,
    approvedBuilder?: string,
    npmRegistries?: string[],
    loopback?: TestStackConfig['loopback'],
  ) {
    for (const directory of [this.storage, this.control]) mkdirSync(directory);
    const images = fixtureImages as TestStackConfig['images'];
    this.broker = new TestStackBroker(
      new TestStackRuntime(this.storage, this.project, {
        compose: 'compose.yaml',
        images,
        loopback,
        builder: approvedBuilder,
        npmRegistries,
      }),
    );
    const capture = stackAuthority(t);
    this.worktree = capture.source.root;
    this.task = this.candidate(capture);
    t.after(async () => {
      await this.broker.close();
      this.task.close();
      await this.assertStopped();
      rmSync(this.directory, { recursive: true, force: true });
    });
  }

  /** Bind the trusted service targets and checked source to an isolated receipt. */
  private candidate(capture: ReturnType<typeof stackAuthority>) {
    const journal = new Coordination(this.storage).admit(capture.source.remote, body);
    assert('close' in journal);
    const task = new HostTask(
      {
        capture,
        common: join(this.worktree, '.git'),
        storage: this.storage,
        executable: '',
        base: 'staging',
        fresh: true,
        runtime: { image: 'compose', base: 'fixture' },
        testStackSocket: join(this.control, testStackSocketName),
      },
      body,
      journal,
    );
    task.worktree = this.worktree;
    writeFileSync(join(this.worktree, 'compose.yaml'), JSON.stringify(fixtureManifest()));
    writeFileSync(join(this.worktree, 'server.cjs'), app);
    writeFileSync(join(this.worktree, 'probe.cjs'), fetchProbe);
    writeFileSync(join(this.worktree, 'red.cjs'), 'process.exit(23)');
    this.edit('first candidate');
    return task;
  }

  /** Make a task-local change before the next check exports its source. */
  edit(content: string) {
    writeFileSync(join(this.worktree, 'message.txt'), content);
  }

  /** Retrieve the public check result and its retained transcript. */
  async check(id: string, signal = this.signal) {
    const observed = id.startsWith('arc-stack ')
      ? await this.lifecycle(id)
      : await this.task.check(id, signal, { owner, activity });
    const output = readFileSync(observed.log, 'utf8');
    return { ...observed, output };
  }

  /** Use the public stack clients, including retained observations for refused startup. */
  private async lifecycle(id: string) {
    const { task, signal } = this;
    const { shell } = task.capture.inspect(owner, activity).grants;
    const run = stackCommands(shell, signal, task).get(id);
    assert(run);
    const before = task.observations().length;
    const failure = await run([]).then(
      () => undefined,
      (error: unknown) => error,
    );
    const check = task
      .observations<{ check?: Awaited<ReturnType<HostTask['check']>> }>()
      .slice(before)
      .find((event) => event.check?.id === id)?.check;
    if (!check) throw failure ?? new Error('Missing stack observation');
    if (failure && check.status !== null) throw failure;
    return check;
  }

  /** Query Docker's live inventory to distinguish cleanup from a successful reply alone. */
  async assertStopped() {
    const filter = ['--filter', 'label=com.docker.compose.project=' + this.project];
    for (const resource of ['container', 'network', 'volume']) {
      const flags = resource === 'container' ? ['--all', '--quiet'] : ['--quiet'];
      assert.equal((await docker(resource, 'ls', ...flags, ...filter)).trim(), '');
    }
  }
}

function stackAuthority(t: TestContext) {
  const lifecycle = ['up', 'status', 'logs', 'down', 'restart'].map(
    (action) => 'arc-stack ' + action,
  );
  const app = [
    'node probe.cjs',
    'node red.cjs',
    'node image.cjs',
    'node packages.cjs',
    'cat /tmp/boots',
  ];
  const cache = ['redis-cli SET receipt private', 'redis-cli GET receipt'];
  return nativeActivity(t, {
    commands: [...lifecycle, 'node', 'cat', ...cache],
    services: ['app', 'cache'],
    restartService: 'app',
    optionalChecks: [
      ...app.map((command) => ({ command, service: 'app' })),
      ...cache.map((command) => ({ command, service: 'cache' })),
    ],
  }).authority;
}
