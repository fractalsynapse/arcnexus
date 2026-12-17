import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CheckCacheFixture, fixtureCommand } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

function setup(t: TestContext, probe = '') {
  const fixture = new CheckCacheFixture(t, probe);
  const run = (signal = t.signal) => fixture.task.check(fixtureCommand, signal, fixture.scope);
  return { fixture, run };
}

test(
  'VI-18 unchanged evidence survives worktree relocation and excludes ambient packages',
  native,
  async (t) => {
    const { fixture, run } = setup(t);
    const first = await run();
    assert.equal(first.status, 0);
    assert.equal(readFileSync(first.log, 'utf8'), '');
    fixture.task.note({ checkpoint: 'same checkpoint', baseRevision: 'same base' });
    assert.deepEqual(await run(), first);
    mkdirSync(join(fixture.source, 'node_modules'));
    writeFileSync(
      join(fixture.source, 'node_modules', '.package-lock.json'),
      '{"dependencies":"changed"}',
    );
    fixture.restart();
    assert.deepEqual(await run(), first);
    assert.notEqual(fixture.task.worktree, fixture.source);
    await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' });
  },
);

test('VI-18 retain the latest failed exit until the actual input changes', native, async (t) => {
  const { fixture, run } = setup(
    t,
    "const status=require('node:fs').readFileSync('fixture.txt','utf8')==='original'?37:0; console.log('fixture exit '+status); process.exit(status)",
  );
  const failed = await run();
  assert.equal(failed.status, 37);
  assert.equal(readFileSync(failed.log, 'utf8'), 'fixture exit 37\n');
  assert.equal((await run()).log, failed.log);
  assert.equal(fixture.task.pendingCheck(fixture.scope)?.log, failed.log);
  fixture.change();
  const passed = await run();
  assert.notEqual(passed.log, failed.log);
  assert.equal(passed.status, 0);
  assert.equal(fixture.task.pendingCheck(fixture.scope), undefined);
});

test('VI-18 a missing or modified latest log never exposes an older success', native, async (t) => {
  const { fixture, run } = setup(t);
  const first = await run();
  const events = fixture.task.observations<{
    command?: import('../../src/index.js').CommandObservation;
  }>();
  const command = events.findLast((event) => event.command)?.command;
  assert(command);
  const log = fixture.task.store('missing.log', 'failure');
  fixture.task.note({ command: { ...command, log, status: 37 } });
  unlinkSync(log);
  const second = await run();
  assert.notEqual(second.log, first.log);
  assert.notEqual(second.log, log);
  writeFileSync(second.log, 'tampered');
  const third = await run();
  assert.notEqual(third.log, first.log);
  assert.notEqual(third.log, second.log);
});

test(
  'VI-18 reject ungranted arguments, missing provenance, changed inputs and expectation drift',
  native,
  async (t) => {
    const { fixture, run } = setup(t);
    const { task, scope } = fixture;
    task.note({ check: { id: fixtureCommand, status: 0, log: 'unknown' }, scope });
    const first = await run();
    assert.notEqual(first.log, 'unknown');
    const check = (id: string) => task.check(id, t.signal, scope);
    for (const suffix of [' /tmp', ' ..', ' {unresolved}', ' && cat fixture.txt', ' --network'])
      await assert.rejects(check(fixtureCommand + suffix), /Unavailable/);
    const other = await task.check(fixtureCommand, t.signal, { ...scope, activity: 'testing' });
    assert.equal(other.log, first.log);
    const negative = await task.check(fixtureCommand, t.signal, { ...scope, expected: 'fail' });
    assert.notEqual(negative.log, first.log);
    writeFileSync(join(task.worktree!, 'fixture.txt'), 'uncommitted');
    assert.notEqual((await run()).log, negative.log);
  },
);
