import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { docker } from '../../src/docker-host-image.js';
import { ComposeScenario, fixtureImages } from '../fixtures/test-stack.js';

export const suite = {
  owner: 'launcher-app',
  level: 'integration',
  tags: ['native', 'compose'],
} as const;
const builder = process.env.ARC_COMPOSE_BUILDKIT_IMAGE;
const recipe = [
  'FROM arc-tools',
  'USER root',
  'RUN install -d -o node -g node /built',
  'WORKDIR /built',
  'USER node',
  'COPY --chown=node:node package.json package-lock.json ./',
  'COPY --chown=node:node vendor ./vendor',
  'RUN npm ci --offline --ignore-scripts --no-audit --no-fund',
].join('\n');

test(
  'offline Compose rebuilds follow Dockerfile and dependency changes and restart one service',
  {
    skip: !builder || !fixtureImages.app || !fixtureImages.cache,
  },
  async (t) => {
    const task = new ComposeScenario(t, builder);
    prepare(task);
    await task.broker.listen(task.control);
    const initial = await probe(task, 'first', '1.0.0');
    await task.check('redis-set').then((result) => assert.equal(result.status, 0, result.output));
    const stable = await container(task, 'cache');
    const sidecar = await container(task, 'sidecar');
    writeRecipe(task, 'second');
    const changed = await probe(task, 'second', '1.0.0');
    assert.notEqual(changed.images?.app, initial.images?.app);
    updateDependency(task, '2.0.0');
    const updated = await probe(task, 'second', '2.0.0');
    assert.notEqual(updated.images?.app, changed.images?.app);
    assert.equal(updated.images?.sidecar, initial.images?.sidecar);
    assert.equal(await container(task, 'sidecar'), sidecar);
    await restartAndCheck(task, stable, updated.images?.app);
    await rejectHostNetworking(task, updated.images?.app);
    const stopped = await task.check('down');
    assert.equal(stopped.status, 0, stopped.output);
    await task.assertStopped();
    await assertBuildCleanup(task);
  },
);

/** Register the current test outputs and the single restart target. */
function prepare(task: ComposeScenario) {
  execFileSync('/usr/bin/git', ['init', '-q', task.worktree]);
  mkdirSync(join(task.worktree, 'tools'));
  mkdirSync(join(task.worktree, 'app', 'vendor', 'fixture'), { recursive: true });
  writeFileSync(
    join(task.worktree, 'tools', 'Dockerfile'),
    'FROM arc-tools\nLABEL fixture=stable\n',
  );
  writeFileSync(join(task.worktree, 'compose.yaml'), JSON.stringify(manifest()));
  writeRecipe(task, 'first');
  updateDependency(task, '1.0.0');
  Object.assign(task.task.capture.operations, {
    'image-probe': operation('image-probe', 'exec', 'node', [
      '-p',
      'JSON.stringify({recipe:process.env.RECIPE,dependency:require("arc-fixture/package.json").version})',
    ]),
    'restart-app': operation('restart-app', 'restart', 'arc-test-stack', []),
    'boot-count': operation('boot-count', 'exec', 'cat', ['/tmp/boots']),
  });
}

/** Give each built service a separate context and access to the same approved toolchain. */
function manifest() {
  const base = { additional_contexts: { 'arc-tools': 'docker-image://app' } };
  return {
    services: {
      app: {
        build: { ...base, context: './app' },
        user: '1000:1000',
        working_dir: '/built',
        entrypoint: ['/bin/sh', '-ec'],
        command: ['echo boot >> /tmp/boots; exec sleep infinity'],
        healthcheck: { interval: '1s', test: ['CMD', 'test', '-s', '/tmp/boots'] },
      },
      sidecar: {
        build: { ...base, context: './tools' },
        user: '1000:1000',
        entrypoint: ['sleep'],
        command: ['infinity'],
      },
      cache: {
        image: 'cache',
        user: '999:1000',
        working_dir: '/data',
        healthcheck: { interval: '1s', test: ['CMD', 'redis-cli', 'ping'] },
      },
    },
  };
}

/** Change the candidate's Dockerfile independently of its npm dependency inputs. */
function writeRecipe(task: ComposeScenario, version: string, addition = '') {
  writeFileSync(
    join(task.worktree, 'app', 'Dockerfile'),
    recipe + '\nENV RECIPE=' + version + '\n' + addition,
  );
}

/** Install a local npm dependency from the candidate and keep its lockfile synchronized. */
function updateDependency(task: ComposeScenario, version: string) {
  const root = join(task.worktree, 'app');
  const name = 'arc-fixture';
  const path = 'vendor/fixture';
  const dependencies = { [name]: 'file:' + path };
  const manifest = { name: 'stack-fixture', version: '1.0.0', dependencies };
  writeFileSync(join(root, path, 'package.json'), JSON.stringify({ name, version }));
  writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({
      ...manifest,
      lockfileVersion: 3,
      packages: {
        '': manifest,
        ['node_modules/' + name]: { resolved: path, link: true },
        [path]: { name, version },
      },
    }),
  );
}

/** Capture the test command and restart authority through the regular check binding. */
function operation(id: string, action: 'exec' | 'restart', command: string, args: string[]) {
  return {
    id,
    category: 'integration-test',
    network: false,
    command,
    args,
    testStack: { action, serviceParameter: 'service' },
    parameters: { service: { type: 'string', default: 'app' } },
  };
}

/** Verify actual application bytes and dependency metadata from the rebuilt image. */
async function probe(task: ComposeScenario, version: string, dependency: string) {
  const result = await task.check('image-probe');
  assert.equal(result.status, 0, result.output);
  assert(result.output.includes(JSON.stringify({ recipe: version, dependency })), result.output);
  return result;
}

/** Restart the process in the chosen container and preserve sibling services and state. */
async function restartAndCheck(task: ComposeScenario, cache: string, image: string | undefined) {
  const own = await container(task, 'app');
  const sidecar = await container(task, 'sidecar');
  const restarted = await task.check('restart-app');
  assert.equal(restarted.status, 0, restarted.output);
  assert.equal(restarted.images?.app, image);
  assert.equal(await container(task, 'app'), own);
  assert.equal(await container(task, 'cache'), cache);
  assert.equal(await container(task, 'sidecar'), sidecar);
  const counter = await task.check('boot-count');
  assert.equal(counter.status, 0, counter.output);
  assert.match(counter.output, /boot\nboot\n/);
  const redis = await task.check('redis-get');
  assert.equal(redis.status, 0, redis.output);
  assert.match(redis.output, /^private$/m);
}

/** Refuse an ungranted build entitlement before changing the running stack. */
async function rejectHostNetworking(task: ComposeScenario, running: string | undefined) {
  writeRecipe(task, 'refused', 'RUN --network=host true\n');
  const failed = await task.check('up');
  assert.equal(failed.status, null);
  assert.match(failed.diagnostic ?? '', /network\.host|not allowed/);
  const observed = await task.check('status');
  assert.equal(observed.images?.app, running);
}

/** Read only the service owned by this native test receipt. */
async function container(task: ComposeScenario, service: string) {
  return (
    await docker(
      'container',
      'ls',
      '-q',
      '--filter',
      'label=com.docker.compose.project=' + task.project,
      '--filter',
      'label=com.docker.compose.service=' + service,
    )
  ).trim();
}

/** Verify that test teardown discarded the builder and its locally loaded image tags. */
async function assertBuildCleanup(task: ComposeScenario) {
  const builderName = 'buildx_buildkit_' + task.project + '-build0';
  assert.equal(
    (await docker('container', 'ls', '-aq', '--filter', 'name=^/' + builderName + '$')).trim(),
    '',
  );
  assert.equal(
    (await docker('volume', 'ls', '-q', '--filter', 'name=' + builderName + '_state')).trim(),
    '',
  );
  assert.equal(
    (
      await docker('image', 'ls', '-q', '--filter', 'reference=' + task.project + '-build-image:*')
    ).trim(),
    '',
  );
}
