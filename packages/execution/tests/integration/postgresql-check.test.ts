import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { HostTask } from '../../src/index.js';
import { PostgresqlCheckFixture } from '../fixtures/postgresql-check.js';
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

// EX-40/41/43/44: missing trusted preparation consumption is the first intended
// red. SQL and retained completion assertions stay downstream for Implementation.
// Preserve EX-42 red at f6036d50, 428-3-clarification.json, output SHA-256
// fb2fc50a4ac7f7e198a2f8576163933833314802e5cacf1887e028d0ea4a5ff8.
test(
  'HostTask.check consumes trusted preparation and retains its fenced real SQL result',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const fixture = new PostgresqlCheckFixture(t);
    const admitted = await fixture.open();
    const config = { ...admitted.config, requiredCheck: fixture.prepared(admitted) };
    const task = new HostTask(config, admitted.goal, admitted.journal);
    task.worktree = admitted.worktree;
    const result = await task.check('fixture-check', new AbortController().signal, {
      owner: 'work',
      activity: 'testing',
      expected: 'pass',
    });
    assert.match(
      readFileSync(result.log, 'utf8'),
      /PostgreSQL probe loaded with pg/,
      'Setup failed before the actual PostgreSQL probe',
    );
    assert(fixture.preparation, 'EX-40: HostTask.check ignored trusted PostgreSQL preparation');
    assert.equal(fixture.preparation.project, fixture.owner.remote);
    assert.deepEqual(fixture.preparation.assignment, fixture.assignment);
    assert.equal(result.status, 0, readFileSync(result.log, 'utf8'));
    assert.match(readFileSync(result.log, 'utf8'), /"confined":true/);
    assert.equal(readFileSync(fixture.production.root + '/baseline', 'utf8'), 'durable evidence\n');
    await retainedResult(fixture, task, result.log);
    await fixture.provider.stopped();
  },
);

/** Reject missing artifact bytes, altered assignment and replay through public persistence. */
async function retainedResult(fixture: PostgresqlCheckFixture, task: HostTask, log: string) {
    const retained = await fixture.requests.requiredChecks(fixture.caller, fixture.owner.request);
    assert.equal(retained.length, 1);
    assert.deepEqual(retained[0]!.assignment, fixture.assignment);
    assert(retained[0]!.artifacts.includes(log));
    for (const artifact of retained[0]!.artifacts) {
      assert.equal(task.readFile(artifact).text, readFileSync(artifact, 'utf8'));
    }
    await assert.rejects(fixture.requests.completeRequiredCheck(fixture.owner, retained[0]!));
 }
