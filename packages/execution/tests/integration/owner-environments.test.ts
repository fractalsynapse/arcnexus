import { Architecture } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { CheckCacheFixture } from '../fixtures/check-cache.js';
import * as execution from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['native'] } as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };

test(
  'baseline admission is separate from engineering acceptance and reuses matching observations',
  native,
  async (t) => {
    const { task } = new CheckCacheFixture(t, '');
    const verify = () => execution.verifyOwnerEnvironments(task, ['owner'], t.signal);
    await verify();
    await verify();
    const records = task.observations<{
      baselineCommand?: unknown;
      check?: unknown;
      command?: unknown;
    }>();
    assert.equal(records.filter((e) => e.baselineCommand).length, 2);
    assert.ok(!records.some((e) => e.check || e.command));
    await assert.rejects(execution.verifyOwnerEnvironments(task, ['foreign'], t.signal), /owner/);
  },
);

test('a broken baseline blocks work even when the command exists', native, async (t) => {
  const { task } = new CheckCacheFixture(t, 'process.exit(7)');
  await assert.rejects(
    execution.verifyOwnerEnvironments(task, ['owner'], t.signal),
    /owner.*node probe.cjs/,
  );
});

test('baseline refuses changed source, cancellation and a tampered result', native, async (t) => {
  const { task, source } = new CheckCacheFixture(t, '');
  const verify = (signal = t.signal) => execution.verifyOwnerEnvironments(task, ['owner'], signal);
  await assert.rejects(verify(AbortSignal.abort()), /abort/i);
  await verify();
  const records = () =>
    task
      .observations<{ baselineCommand?: { log: string } }>()
      .flatMap((e) => (e.baselineCommand ? [e.baselineCommand.log] : []));
  writeFileSync(records()[0]!, 'changed');
  await verify();
  assert.equal(records().length, 3);
  writeFileSync(join(source, 'fixture.txt'), 'unapproved');
  await assert.rejects(verify(), /differs from captured source/);
});

test(
  'hosted dispatch checks availability without running owner suites as task preparation',
  native,
  async (t) => {
    const { task } = new CheckCacheFixture(t, 'process.exit(7)');
    const storage = task.config.storage;
    const host = new execution.Execution(new Architecture(), new Coordination(storage), storage);
    Object.defineProperty(task.journal, 'stagingReceipt', { value: 'isolated' });
    task.branch = '10-task';
    recordPlan(task);
    await host.prepare(task, '10', t.signal);
    const records = task.observations<{
      commandAvailability?: { source: string };
      baselineCommand?: unknown;
    }>();
    const report = records.find((entry) => entry.commandAvailability)?.commandAvailability;
    assert(report);
    assert.match(report.source, /^[0-9a-f]{64}$/);
    assert(!records.some((entry) => entry.baselineCommand));
    await assert.rejects(
      execution.verifyOwnerEnvironments(task, ['owner'], t.signal),
      /owner.*node probe.cjs/,
    );
  },
);

function recordPlan(task: execution.HostTask) {
  task.record({
    plan: {
      focus: { purpose: 'Serve reports', objectives: ['Complete'], constraints: ['Retain'] },
      milestones: [
        {
          id: 'accounts',
          owner: 'owner',
          criteria: [{ id: 'balance', description: 'Retain balances' }],
          steps: [],
        },
      ],
    },
  });
}
