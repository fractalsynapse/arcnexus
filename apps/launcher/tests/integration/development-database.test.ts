import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { platformMigrations } from '../../../db/src/index.js';
import { snapshotDigest } from '../../../../packages/execution/src/index.js';
import { textDigest } from '../../../../packages/foundation/src/index.js';
import { TestStackRuntime } from '../../src/test-stack-runtime.js';

export const suite = {
  owner: 'launcher-app',
  level: 'integration',
  tags: ['native', 'compose'],
} as const;
const builder = process.env.ARC_COMPOSE_BUILDKIT_IMAGE;
const runner = process.env.ARC_DEVELOPMENT_TOOLS_IMAGE;
const db = process.env.ARC_DEVELOPMENT_DATABASE_IMAGE;

function snapshot(storage: string) {
  const path = mkdtempSync(join(storage, 'stack-source-'));
  chmodSync(path, 0o755);
  return { directory: basename(path), digest: snapshotDigest(process.cwd(), path) };
}

function development(t: TestContext) {
  assert(runner && db && builder);
  const storage = mkdtempSync(join(tmpdir(), 'development-stack-'));
  const stack = new TestStackRuntime(storage, 'dev-' + randomUUID(), {
    builder,
    compose: 'apps/host/compose.test.yaml',
    images: { 'arcnexus-test-runner': runner, 'postgres:18.7-bookworm': db },
  });
  t.after(async () => {
    const stopped = await stack.stop();
    assert.equal(stopped.status, 0, stopped.output);
    rmSync(storage, { recursive: true, force: true });
  });
  const source = snapshot(storage);
  const run = async (action: Parameters<TestStackRuntime['apply']>[0]) => {
    const result = await stack.apply(action, t.signal);
    assert.equal(result.status, 0, JSON.stringify(result));
    return result.output;
  };
  const sql = (query: string) =>
    run({
      action: 'exec',
      source,
      service: 'postgres',
      cwd: '',
      executable: 'psql',
      args: ['-X', '-v', 'ON_ERROR_STOP=1', '-U', 'arcnexus', '-Atc', query],
    });
  return { source, run, sql };
}

test(
  'the project development specification installs and verifies the complete ledger before readiness and on restart',
  { skip: !builder || !runner || !db },
  async (t) => {
    const { source, run, sql } = development(t);
    await run({ action: 'up', source });
    const expected = platformMigrations
      .flatMap((group) => group.entries.map(({ id, sql }) => id + '|' + textDigest(sql)))
      .sort();
    const ledger = async () =>
      (await sql('SELECT id,digest FROM arcnexus_platform.migrations'))
        .split('\n')
        .filter((row) => row.includes('|'))
        .sort();
    assert.deepEqual(await ledger(), expected);
    await sql("CREATE TABLE keep_state (value text); INSERT INTO keep_state VALUES ('unchanged')");
    await run({ action: 'restart', service: 'tests', source });
    assert.deepEqual(await ledger(), expected);
    assert.match(await sql('SELECT value FROM keep_state'), /^unchanged$/m);
    const logs = await run({ action: 'logs' });
    assert.equal(logs.split('Database migrations verified').length - 1, 2);
  },
);
