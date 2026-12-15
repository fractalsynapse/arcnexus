import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { git } from '../../src/git.js';
import { verifyLandedChecks, orderedChecks } from '../../src/index.js';
import type { LandedCheckPolicy } from '../../../architecture/src/index.js';
import { CheckCacheFixture, fixtureOperation } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

function landedFixture(fixture: CheckCacheFixture, policy: LandedCheckPolicy) {
  const { source } = fixture;
  fixture.change();
  const landed = git(fixture.task.worktree!, 'rev-parse', 'HEAD');
  const original = git(source, 'rev-parse', 'HEAD');
  fixture.restart({
    ...fixtureOperation,
    tool: 'check',
    command: '/usr/bin/cat',
    args: ['fixture.txt'],
  });
  const { task } = fixture;
  const issueWorkspace = task.worktree!;
  git(issueWorkspace, 'checkout', '--detach', original);
  const authority = {
    ...task.capture,
    project: {
      ...task.capture.project,
      checks: { acceptance: ['unused'], [policy]: ['fixture-check'] },
    },
  };
  return { task, authority, landed, issueWorkspace };
}

for (const policy of ['staging', 'production'] as const)
  test(
    policy + ' checks use the exact landed tree and preserve the issue worktree',
    { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
    async (t) => {
      const { task, authority, landed, issueWorkspace } = landedFixture(
        new CheckCacheFixture(t),
        policy,
      );
      const results = await verifyLandedChecks(
        task,
        authority,
        landed,
        new AbortController().signal,
        policy,
      );
      assert.equal(task.worktree, issueWorkspace);
      assert.equal(readFileSync(issueWorkspace + '/fixture.txt', 'utf8'), 'original');
      assert.deepEqual(
        results.map(({ id }) => id),
        ['fixture-check'],
      );
      assert.equal(results[0]?.status, 0);
      assert.match(results[0]!.log, new RegExp(policy + '-fixture-check\\.log$'));
      assert.equal(readFileSync(results[0]!.log, 'utf8'), 'changed');
      assert(!existsSync(results[0]!.cwd));
      assert.equal(
        task.observations<{ check?: unknown }>().some(({ check }) => check),
        false,
      );
    },
  );

test('independent provider verification starts alongside confined verification but preserves evidence order', async (t) => {
  const { task } = new CheckCacheFixture(t);
  const local = 'fixture-check';
  const stack = {
    ...fixtureOperation,
    id: 'service',
    parallelWith: local,
    testStack: { action: 'exec' as const, serviceParameter: 'service' },
  };
  const capture = { ...task.capture, operations: { ...task.capture.operations, service: stack } };
  const requests = [local, 'service', local].map((id) => ({ id }));
  const order: string[] = [];
  const evidence = await orderedChecks(capture, requests, async ({ id }) => {
    order.push(id);
    await Promise.resolve();
    order.push('done ' + id);
    return id;
  });
  assert.deepEqual(order, [
    local,
    'service',
    'done ' + local,
    'done service',
    local,
    'done ' + local,
  ]);
  assert.deepEqual(evidence, [local, 'service', local]);
});
