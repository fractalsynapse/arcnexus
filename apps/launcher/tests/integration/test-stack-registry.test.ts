import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ComposeScenario, fixtureImages } from '../fixtures/test-stack.js';

export const suite = {
  owner: 'launcher-app',
  level: 'integration',
  tags: ['native', 'compose', 'npm'],
} as const;
const builder = process.env.ARC_COMPOSE_BUILDKIT_IMAGE;
const registry = 'https://registry.npmjs.org';

const packages = {
  'yocto-queue': {
    version: '1.2.2',
    resolved: registry + '/yocto-queue/-/yocto-queue-1.2.2.tgz',
    integrity:
      'sha512-4LCcse/U2MHZ63HAJVE+v71o7yOdIe4cZ70Wpf8D/IyjDKYQLV5GD46B+hSTjJsvV5PztjvHoU580EftxjDZFQ==',
  },
  'is-number': {
    version: '7.0.0',
    resolved: registry + '/is-number/-/is-number-7.0.0.tgz',
    integrity:
      'sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==',
  },
};

const Dockerfile =
  [
    'FROM arc-tools',
    'USER root',
    'RUN install -d -o node -g node /built',
    'WORKDIR /built',
    'USER node',
    'COPY --chown=node:node package.json package-lock.json ./',
    'RUN --mount=from=arc-npm-inputs,target=/arc/npm-inputs set -- /arc/npm-inputs/*.tgz; if [ -f "$1" ]; then npm cache add --offline --ignore-scripts "$@"; fi && npm ci --offline --ignore-scripts --no-audit --no-fund',
  ].join('\n') + '\n';

test(
  'the provider fetches approved locked npm packages for an offline Compose rebuild',
  {
    skip: !builder || !fixtureImages.app,
  },
  async (t) => {
    const previousMode = process.umask(0o077);
    t.after(() => {
      process.umask(previousMode);
    });
    const powered = new ComposeScenario(t, builder, [registry]);
    const cold = new ComposeScenario(t, builder);
    await Promise.all([prepare(powered), prepare(cold)]);
    const missing = await cold.check('package-probe');
    assert.equal(missing.status, null);
    assert.match(missing.diagnostic ?? '', /ENOTCACHED|only-if-cached/);
    const first = await powered.check('package-probe');
    assert.equal(first.status, 0, first.output);
    assert.match(first.output, /1 fetched, 0 reused/);
    assert.match(first.output, /^\{"yocto-queue":"1\.2\.2"\}$/m);
    writeLock(powered, packages);
    const updated = await powered.check('package-probe');
    assert.equal(updated.status, 0, updated.output);
    assert.match(updated.output, /1 fetched, 1 reused/);
    assert.match(updated.output, /"is-number":"7\.0\.0"/);
    assert.notEqual(updated.images?.app, first.images?.app);
    await rejectBadInputs(powered, updated.images?.app);
  },
);

/** Run package inspection from the image built by the same receipt and provider. */
async function prepare(task: ComposeScenario) {
  execFileSync('/usr/bin/git', ['init', '-q', task.worktree]);
  writeFileSync(join(task.worktree, 'Dockerfile'), Dockerfile);
  writeFileSync(
    join(task.worktree, 'compose.yaml'),
    JSON.stringify({
      services: {
        app: {
          build: {
            context: '.',
            additional_contexts: {
              'arc-tools': 'docker-image://app',
              'arc-npm-inputs': 'npm-lock://package-lock.json',
            },
          },
          user: '1000:1000',
          working_dir: '/built',
          entrypoint: ['sleep'],
          command: ['infinity'],
        },
      },
    }),
  );
  Object.assign(task.task.capture.operations, { 'package-probe': packageProbe() });
  writeLock(task, { 'yocto-queue': packages['yocto-queue'] });
  await task.broker.listen(task.control);
}

/** Give the regular check dispatcher an exact test command and a named service. */
function packageProbe() {
  const expression =
    'const {readFileSync}=require("node:fs"); const manifest=require("./package.json"); console.log(JSON.stringify(Object.fromEntries(Object.keys(manifest.dependencies).map(name=>[name, JSON.parse(readFileSync("./node_modules/"+name+"/package.json")).version]))));';
  return {
    id: 'package-probe',
    category: 'integration-test',
    network: false,
    command: 'node',
    args: ['-e', expression],
    testStack: { action: 'exec', serviceParameter: 'service' },
    parameters: { service: { type: 'string', default: 'app' } },
  };
}

/** Retain a literal lock tree with only named immutable archive identities. */
function writeLock(
  task: ComposeScenario,
  selected: Record<string, { version: string; resolved: string; integrity: string }>,
) {
  const manifest = {
    name: 'arc-registry-fixture',
    version: '1.0.0',
    dependencies: Object.fromEntries(
      Object.entries(selected).map(([name, value]) => [name, value.version]),
    ),
  };
  const dependencies = Object.fromEntries(
    Object.entries(selected).map(([name, value]) => ['node_modules/' + name, value]),
  );
  writeFileSync(join(task.worktree, 'package.json'), JSON.stringify(manifest));
  writeFileSync(
    join(task.worktree, 'package-lock.json'),
    JSON.stringify({
      ...manifest,
      lockfileVersion: 3,
      packages: { '': manifest, ...dependencies },
    }),
  );
}

/** Refuse external origins and bad integrity while keeping the prior runtime selection. */
async function rejectBadInputs(task: ComposeScenario, running: string | undefined) {
  const cached = packages['yocto-queue'];
  writeLock(task, {
    'yocto-queue': { ...cached, resolved: 'https://unapproved.invalid/dependency.tgz' },
  });
  const outside = await task.check('up');
  assert.equal(outside.status, null);
  assert.match(outside.diagnostic ?? '', /outside an approved registry/);
  writeLock(task, {
    'yocto-queue': { ...cached, integrity: 'sha512-' + Buffer.alloc(64).toString('base64') },
  });
  const mismatch = await task.check('up');
  assert.equal(mismatch.status, null);
  assert.match(mismatch.diagnostic ?? '', /integrity mismatch/);
  assert.equal((await task.check('status')).images?.app, running);
}
