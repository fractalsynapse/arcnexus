import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RequiredCheckAssignment } from '../../../coordination/src/index.js';
import { HostTask } from '../../src/index.js';
import { PostgresqlCheckFixture } from '../fixtures/postgresql-check.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

// Each field is independently substituted: partial matching must never authorize SQL.
test(
  'trusted PostgreSQL preparation refuses foreign or stale assignment context',
  {
    skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1',
  },
  async (t) => {
    const fixture = new PostgresqlCheckFixture(t);
    const admitted = await fixture.open();
    assert(fixture.assignment);
    for (const assignment of mismatches(fixture.assignment)) {
      const requiredCheck = { ...fixture.prepared(admitted), assignment };
      const task = new HostTask(
        { ...admitted.config, requiredCheck },
        admitted.goal,
        admitted.journal,
      );
      task.worktree = admitted.worktree;
      const result = await task.check('fixture-check', new AbortController().signal, {
        owner: 'work',
        activity: 'testing',
        expected: 'pass',
      });
      assert.equal(
        result.status,
        null,
        'Foreign assignment executed: ' + JSON.stringify(assignment),
      );
      assert(result.reason, 'Refusal needs an attributable diagnostic');
      assert.equal(fixture.preparation, undefined, 'Foreign context reached trusted preparation');
      assert.equal(readFileSync(result.log, 'utf8').includes('PostgreSQL probe loaded'), false);
    }
    await fixture.provider.controls();
  },
);

/** Change one captured identity at a time, including operation and typed demand. */
function mismatches(assignment: RequiredCheckAssignment): RequiredCheckAssignment[] {
  const identities = [
    'id',
    'receipt',
    'execution',
    'candidate',
    'authority',
    'owner',
    'activity',
    'provider',
    'runtime',
    'fixture',
    'attempt',
  ] as const;
  return [
    ...identities.map((key) => ({ ...assignment, [key]: assignment[key] + '-foreign' })),
    { ...assignment, run: assignment.run + 1 },
    { ...assignment, check: { ...assignment.check, operation: 'failing-check' } },
    {
      ...assignment,
      check: { ...assignment.check, parameters: { 'disposable-postgresql': false } },
    },
    {
      ...assignment,
      check: {
        ...assignment.check,
        parameters: {
          ...assignment.check.parameters,
          socketDirectory: '/provider-neighbor-socket',
        },
      },
    },
  ];
}
