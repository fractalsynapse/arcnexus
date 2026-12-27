import { stackProgress } from '../../../../packages/execution/src/test-stack-protocol.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { docker } from '../../src/docker-host-image.js';
import { TestStackBroker } from '../../src/test-stack-broker.js';
import type { TestStackPredecessor } from '../../src/test-stack-compose.js';
import { TestStackRuntime } from '../../src/test-stack-runtime.js';

export const suite = {
  owner: 'launcher-app',
  level: 'integration',
  tags: ['native', 'compose'],
} as const;

const enabled = process.env.ARC_TEST_STACK_ADMISSION === '1';
const fixtureImage = process.env.ARC_TEST_STACK_ADMISSION_IMAGE;

test(
  'an admitted test stack reserves its private Docker network before a command starts and cleans it at exit',
  {
    skip: !enabled,
  },
  async (t) => {
    const fixture = new ReservationFixture(t);
    await fixture.listen();
    const id = await fixture.network();
    assert.ok(id, 'receipt has no private network reservation before the Host command');
    const bridge = await docker('network', 'inspect', '--format', '{{.Driver}} {{.Internal}}', id);
    assert.equal(bridge.trim(), 'bridge true');
    await fixture.close();
    assert.equal(await fixture.network(), '');
  },
);

test(
  'a failed Compose service reports no test exit and reuses the reservation after recovery',
  {
    skip: !enabled || !fixtureImage,
  },
  async (t) => {
    const fixture = new ReservationFixture(t, fixtureImage);
    await fixture.listen();
    const network = await fixture.network();
    const failed = await fixture.command('exit 42');
    assert.equal(failed.status, null, failed.output);
    assert.equal(failed.providerFailure, 'test-stack');
    assert.match(failed.diagnostic ?? '', /exited|not running|failed/i);
    const rerun = await fixture.command(
      'exec tail -f /dev/null',
      "console.error('observed diagnostic');process.exit(23)",
    );
    assert.match(rerun.output, /observed diagnostic/);
    assert.equal(rerun.status, 23, rerun.output);
    assert.equal(rerun.providerFailure, undefined);
    assert.equal(await fixture.network(), network);
  },
);

test(
  'the admitted predecessor build is verified and read-only in the selected service',
  { skip: !enabled || !fixtureImage },
  async (t) => {
    const fixture = new ReservationFixture(t, fixtureImage, predecessorBuild);
    await fixture.listen();
    const command = [
      'const { entry, revision } = JSON.parse(process.env.ARC_TEST_PREDECESSOR);',
      'const fs = require("node:fs");',
      'require(entry);',
      'try { fs.writeFileSync(entry, "wrong"); } catch (error) {',
      '  if (error.code === "EROFS") { console.log(revision); process.exit(0); }',
      '  throw error;',
      '}',
      'process.exit(1);',
    ].join('\n');
    const result = await fixture.command('exec tail -f /dev/null', command);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /ArcNexus verified predecessor/);
    assert.match(result.output, /built predecessor/);
  },
);

test(
  'admission refuses a changed predecessor archive before reserving capacity',
  { skip: !enabled },
  async (t) => {
    const fixture = new ReservationFixture(t, undefined, (root) => {
      const input = predecessorBuild(root);
      writeFileSync(input.archive, 'changed after approval');
      return input;
    });
    await assert.rejects(fixture.listen(), /differs from its approved SHA-256/);
  },
);

/** Pin a real committed dependency lock and package a small distinguishable build. */
function predecessorBuild(root: string): TestStackPredecessor {
  const lockfile = 'package-lock.json';
  const lock = '{}\n';
  writeFileSync(join(root, lockfile), lock);
  const revision = commitLock(root, lockfile);
  const entry = 'built.cjs';
  writeFileSync(join(root, entry), 'console.log("built predecessor");\n', { mode: 0o600 });
  const archive = join(root, 'predecessor.tar');
  execFileSync('/usr/bin/tar', ['-cf', archive, '-C', root, lockfile, entry]);
  return {
    service: 'tests',
    revision,
    archive,
    sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'),
    lockfile,
    lockSha256: createHash('sha256').update(lock).digest('hex'),
    entry,
  };
}

/** Use a real Git tree so admission can verify the observed lock bytes. */
function commitLock(root: string, lockfile: string) {
  execFileSync('/usr/bin/git', ['init', '--quiet', root]);
  execFileSync('/usr/bin/git', ['add', lockfile], { cwd: root });
  execFileSync(
    '/usr/bin/git',
    [
      '-c',
      'user.name=ArcNexus',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'lock',
    ],
    { cwd: root },
  );
  return execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
}

/** Drive the Launcher broker and Docker with temporary source and an isolated project. */
class ReservationFixture {
  private readonly root = mkdtempSync(join(tmpdir(), 'arc-network-'));
  private readonly storage = join(this.root, 'state');
  private readonly control = join(this.root, 'control');
  private readonly project = 'arc-admission-' + this.root.slice(-6).toLowerCase();
  private readonly signal = new AbortController().signal;
  private readonly runtime: TestStackRuntime;
  private readonly broker: TestStackBroker;

  /** Bind only an explicitly supplied local image and a disposable Compose project. */
  constructor(
    t: TestContext,
    image = 'sha256:' + '1'.repeat(64),
    build?: (root: string) => TestStackPredecessor,
  ) {
    mkdirSync(this.storage);
    mkdirSync(this.control);
    this.writeManifest(this.root, 'exec tail -f /dev/null');
    const predecessor = build?.(this.root);
    this.runtime = new TestStackRuntime(
      this.storage,
      this.project,
      {
        compose: 'compose.yaml',
        images: { fixture: image },
        predecessor,
      },
      this.root,
      predecessor?.revision,
    );
    this.broker = new TestStackBroker(this.runtime);
    t.after(async () => {
      await this.close();
      rmSync(this.root, { recursive: true, force: true });
    });
  }

  /** Run the same pre-worker broker admission as the managed Host. */
  listen() {
    return this.broker.listen(this.control);
  }

  /** Release only this test receipt's resources. */
  close() {
    return this.broker.close();
  }

  /** Observe actual allocated capacity using the exact provider label. */
  async network() {
    return (
      await docker(
        'network',
        'ls',
        '--quiet',
        '--filter',
        'label=io.arcnexus.test-stack=' + this.project,
      )
    ).trim();
  }

  /** Reconcile a changed candidate and request a real command exit. */
  command(serviceCommand: string, probe = 'process.exit(23)') {
    const directory = mkdtempSync(join(this.storage, 'stack-source-'));
    const manifest = this.writeManifest(directory, serviceCommand);
    const source = {
      directory: directory.slice(this.storage.length + 1),
      digest: createHash('sha256').update(manifest).digest('hex'),
    };
    return this.runtime.apply(
      {
        action: 'exec',
        source,
        service: 'tests',
        executable: 'node',
        args: ['-e', probe],
        cwd: '',
      },
      this.signal,
      (frame) => stackProgress.parse(frame),
    );
  }

  /** Set the candidate service state without changing the provider's network configuration. */
  private writeManifest(directory: string, body: string) {
    const manifest = JSON.stringify({
      services: {
        tests: { image: 'fixture', working_dir: '/tmp', command: ['/bin/sh', '-ec', body] },
      },
    });
    writeFileSync(join(directory, 'compose.yaml'), manifest);
    return manifest;
  }
}
