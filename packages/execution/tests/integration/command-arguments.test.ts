import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  requestActivity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { CheckCacheFixture, fixtureCommand } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

function activity(tag: string) {
  return {
    ...requestActivity,
    shell: { commands: ['node'] },
    verification: [fixtureCommand + ' ' + tag],
  };
}

function scopedCommands() {
  const owner = {
    id: 'owner',
    owns: ['probe.cjs', 'fixture.txt'],
    activityFlow: { sequence: ['testing', 'implementation'], requested: [] },
    activities: { testing: activity('testing-tag'), implementation: activity('{owner}') },
  };
  const other = {
    activityFlow: { sequence: ['implementation'], requested: [] },
    activities: { direct: requestActivity, implementation: activity('{owner}') },
  };
  return requestAuthority(owner, other);
}

test(
  'ARC-13 captured activity arguments and trusted owner substitutions reach distinct confined commands',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const { task } = new CheckCacheFixture(t, 'console.log(process.argv[2])');
    task.capture = { ...scopedCommands(), source: task.capture.source };
    const logs = new Set<string>();
    for (const [owner, activity, tag] of [
      ['owner', 'testing', 'testing-tag'],
      ['owner', 'implementation', 'owner'],
      ['other', 'implementation', 'other'],
    ] as const) {
      const id = fixtureCommand + ' ' + tag;
      const run = (command: string) => task.check(command, t.signal, { owner, activity });
      await assert.rejects(run(fixtureCommand + ' unauthorized'), /Unavailable/);
      const check = await run(id);
      assert.equal(check.status, 0);
      assert.deepEqual(check.args, ['probe.cjs', tag]);
      assert.equal(readFileSync(check.log, 'utf8'), tag + '\n');
      assert(!logs.has(check.log));
      logs.add(check.log);
      assert.equal((await run(id)).log, check.log);
    }
  },
);
