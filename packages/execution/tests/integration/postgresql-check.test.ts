import assert from 'node:assert/strict';
import test from 'node:test';
import { ProductionCheckFixture } from '../fixtures/production-check.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const skip = process.env.ARCNEXUS_NATIVE_TESTS !== '1';
const scope = { owner: 'work', activity: 'testing', expected: 'pass' } as const;
const command = 'node nested/command.mjs success';

test(
  'EX-42 missing provider refuses a catalog fixture before ordinary execution',
  { skip },
  async (t) => {
    const task = await new ProductionCheckFixture(t, 'postgresql').open();
    const result = await task.check(command, t.signal, scope);
    assert.equal(result.status, null);
    assert.match(result.diagnostic ?? '', /PostgreSQL/);
  },
);

test(
  'EX-42 a captured private check cannot silently use the ordinary runtime',
  { skip },
  async (t) => {
    const task = await new ProductionCheckFixture(t).open();
    const signal = new AbortController().signal;
    assert.equal((await task.check(command, signal, scope)).status, 0);
    const declaration = {
      owner: scope.owner,
      activity: scope.activity,
      authority: task.capture.source.revision,
      candidate: 'candidate',
      command,
      environment: 'host',
      project: task.capture.source.remote,
      receipt: 'original',
      provider: 'linux',
      runtime: JSON.stringify(task.config.runtime),
    };
    for (const extra of [{}, { socket: '/tmp/other' }]) {
      task.config.postgresql = { declaration: { ...declaration, ...extra } };
      const result = await task.check(command, signal, scope);
      assert.equal(
        result.status,
        null,
        'Missing trusted PostgreSQL preparation must prevent ordinary execution or reuse',
      );
      assert.match(result.diagnostic ?? '', /PostgreSQL/);
    }
  },
);
