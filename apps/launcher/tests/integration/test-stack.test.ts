import * as execution from '../../../../packages/execution/src/index.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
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
      execFileSync('/usr/bin/git', ['init', '-q', scenario.worktree]);
      await scenario.broker.listen(scenario.control);
    }
    const initial = await first.check('probe');
    assert.equal(initial.status, 0, initial.output);
    assert.match(initial.output, /"db":1,"cache":"PONG","candidate":"first candidate"/);
    const seed = await first.check('redis-set');
    assert.equal(seed.status, 0, seed.output);
    for (const id of ['status', 'logs']) {
      const result = await first.check(id);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /app|cache|db/);
    }
    await refreshedCandidate(first, initial);
    const other = await sibling.check('probe');
    assert.equal(other.status, 0, other.output);
    assert.match(other.output, /first candidate/);
    await isolatedState(first, sibling);
    await refusedManifest(first);
    const stopped = await first.check('down');
    assert.equal(stopped.status, 0, stopped.output);
    await first.assertStopped();
    assert.equal((await sibling.check('probe')).status, 0);
  },
);

/** Refresh keeps this task's Redis data and siblings use independent stores. */
async function isolatedState(first: ComposeScenario, sibling: ComposeScenario) {
  const current = await first.check('redis-get');
  const isolated = await sibling.check('redis-get');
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
  const changed = await first.check('probe');
  assert.equal(changed.status, 0, changed.output);
  assert.match(changed.output, /next candidate/);
  assert.notEqual(changed.source, initial.source);
  const red = await first.check('red');
  assert.equal(red.status, 23, red.output);
}

/** Refuse an unsafe candidate manifest before it changes the running stack. */
async function refusedManifest(first: ComposeScenario) {
  const manifestPath = join(first.worktree, 'compose.yaml');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.services.app.privileged = true;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const refused = await first.check('up');
  assert.equal(refused.status, null);
  assert.match(refused.diagnostic ?? '', /privileged/);
}

test(
  'SH-2 scoped Bash manages only its receipt stack and the captured restart service',
  { skip: !Object.values(fixtureImages).every(Boolean) },
  async (t) => {
    const task = new ComposeScenario(t);
    execFileSync('/usr/bin/git', ['init', '-q', task.worktree]);
    await task.broker.listen(task.control);
    const services = execution.stackCommands(task.task, t.signal, 'cache');
    const workspace = join(task.storage, 'public');
    mkdirSync(workspace);
    const version = execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
      encoding: 'utf8',
    });
    const run = await execution.confinedBash({
      signal: t.signal,
      version,
      workspace,
      executables: ['node', ...services.keys()],
      services,
    });
    const up = await run('arc-stack up');
    assert.equal(up.status, 0, up.stderr);
    const status = await run('arc-stack status');
    assert.match(status.stdout, /cache/);
    assert.notEqual((await run('arc-stack restart db')).status, 0);
    const restart = await run('arc-stack restart');
    assert.equal(restart.status, 0, restart.stderr);
    const down = await run('arc-stack down');
    assert.equal(down.status, 0, down.stderr);
    await task.assertStopped();
  },
);
