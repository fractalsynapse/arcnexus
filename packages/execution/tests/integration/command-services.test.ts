import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ActivationTools } from '../../src/activation-tools.js';
import { confinedBash } from '../../src/index.js';
import { StewardFixture } from '../fixtures/steward.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'arc-task-'));
  const workspace = mkdtempSync(join(tmpdir(), 'arc-export-'));
  const { task } = new StewardFixture(t, root);
  t.after(() => {
    task.close();
    rmSync(workspace, { recursive: true, force: true });
  });
  const activate = () =>
    new ActivationTools(
      task,
      { component: 'owner', activity: 'implementation' },
      { goal: 'Change source', assignment: {}, acceptance: [], worktree: root },
      t.signal,
    );
  const activation = activate();
  const version = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
  const run = await confinedBash({
    workspace,
    version,
    signal: t.signal,
    executables: ['node', 'arc-edit', 'arc-question', 'arc-research request'],
    services: activation.commands(),
  });
  return { run, activate, activation, root };
}

test(
  'SH-3 command receipts preserve ownership and reject stale or injected writes',
  native,
  async (t) => {
    const { root, run } = await fixture(t);
    const edit = (fields: object) =>
      run(
        "arc-edit '" +
          JSON.stringify({ path: 'fixture.txt', expected: null, content: 'written', ...fields }) +
          "'",
      );
    assert.match((await run('arc-edit --help')).stdout, /expected/);
    const receipt = await edit({});
    assert.equal(receipt.status, 0, receipt.stderr);
    assert.equal(JSON.parse(receipt.stdout).path, 'fixture.txt');
    assert.deepEqual(await edit({}), receipt);
    assert.deepEqual(
      await run(`arc-edit --stdin <<'JSON'
{"path":"fixture.txt","expected":null,"content":"written"}
JSON`),
      receipt,
    );
    assert.match((await edit({ path: 'other.txt' })).stderr, /captured owners/);
    assert.match((await edit({ content: 'stale' })).stderr, /Stale checked edit/);
    assert.notEqual((await edit({ owner: 'other' })).status, 0);
    assert.equal(readFileSync(join(root, 'fixture.txt'), 'utf8'), 'written');
  },
);

test('EX-16 command handoff survives restart and stops further effects', native, async (t) => {
  const { run, activation, activate } = await fixture(t);
  const result = await run(`arc-question '{"question":"Is this approved?"}'`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(activation.requestedHandoff, true);
  const replay = activate().finish({}) as { scope: string };
  assert.ok(replay.scope);
  assert.deepEqual(replay, {
    scope: replay.scope,
    kind: 'question',
    question: 'Is this approved?',
  });
  assert.match(
    (await run(`arc-edit '{"path":"fixture.txt","expected":null,"content":"late"}'`)).stderr,
    /handoff/,
  );
  assert.match((await run("bash -c 'arc-research archive x'")).stderr, /not authorized/);
});
