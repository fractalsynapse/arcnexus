import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ProductionCheckFixture } from '../fixtures/production-check.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

// EX-42: a declaration is demand, never Host authorization. First prove that the
// ordinary command runs in this environment; sandbox/setup failure is not red.
// A runner that ignores the true declaration and runs normally must fail here.
// This scenario grants no fixture path and starts no candidate-owned server.
test(
  'HostTask.check refuses PostgreSQL demand without trusted preparation',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const ordinary = new ProductionCheckFixture(t);
    const baseline = await ordinary.open();
    ordinary.diagnose(baseline);
    const scope = { owner: 'work', activity: 'testing', expected: 'pass' } as const;
    const signal = new AbortController().signal;
    const control = await baseline.check('fixture-check', signal, scope);
    assert.equal(control.status, 0, 'Setup control failed: ' + readFileSync(control.log, 'utf8'));
    const fixture = new ProductionCheckFixture(t);
    fixture.requirePostgresql();
    const task = await fixture.open();
    const result = await task.check('fixture-check', signal, scope);
    console.log(JSON.stringify({ untrustedPostgresqlDemand: result }));
    assert.equal(result.status, null, 'Untrusted PostgreSQL demand executed the command');
    assert.match(result.reason ?? '', /trusted.*prepar|prepar.*trusted/i);
    assert.equal(readFileSync(result.log, 'utf8').includes('{"phase":"success"'), false);
  },
);
