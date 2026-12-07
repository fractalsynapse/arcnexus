import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { docker } from '../../src/docker-host-image.js';
import { TestStackBroker } from '../../src/test-stack-broker.js';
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
    const rerun = await fixture.command('exec tail -f /dev/null');
    assert.equal(rerun.status, 23, rerun.output);
    assert.equal(rerun.providerFailure, undefined);
    assert.equal(await fixture.network(), network);
  },
);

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
  constructor(t: TestContext, image = 'sha256:' + '1'.repeat(64)) {
    mkdirSync(this.storage);
    mkdirSync(this.control);
    this.writeManifest(this.root, 'exec tail -f /dev/null');
    this.runtime = new TestStackRuntime(
      this.storage,
      this.project,
      {
        compose: 'compose.yaml',
        images: { fixture: image },
      },
      this.root,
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
  command(serviceCommand: string) {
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
        args: ['-e', 'process.exit(23)'],
        cwd: '',
      },
      this.signal,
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
