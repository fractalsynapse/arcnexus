import assert from 'node:assert/strict';
import { existsSync, readFileSync, watch } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { HostTask } from '../../src/index.js';
import { PostgresqlCheckFixture } from '../fixtures/postgresql-check.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

// Run in a fresh outer harness: exact-owner cleanup consumes its disposable fixture.
// Cancellation is triggered only by SQL/confinement output from the actual running check.
test(
  'interrupted PostgreSQL check retains fenced evidence after Host closure',
  {
    skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1',
  },
  async (t) => {
    const fixture = new PostgresqlCheckFixture(t, true);
    const admitted = await fixture.open();
    const config = { ...admitted.config, requiredCheck: fixture.prepared(admitted) };
    const task = new HostTask(config, admitted.goal, admitted.journal);
    task.worktree = admitted.worktree;
    await interrupted(fixture, task);
  },
);

/** Observe real progress before signalling the managed process and querying durable results. */
async function interrupted(fixture: PostgresqlCheckFixture, task: HostTask) {
  const controller = new AbortController();
  const reason = new Error('Interrupt actual PostgreSQL check after confined SQL');
  let progress = '';
  const watcher = watch(task.config.storage, { recursive: true }, (_event, name) => {
    if (!name?.endsWith('fixture-check.log')) return;
    const path = join(task.config.storage, name);
    if (!existsSync(path)) return;
    const text = readFileSync(path, 'utf8');
    if (!text.includes('"confined":true')) return;
    progress = text;
    controller.abort(reason);
  });
  try {
    await task
      .check('fixture-check', controller.signal, {
        owner: 'work',
        activity: 'testing',
        expected: 'pass',
      })
      .catch((error: unknown) => assert.equal(error, reason));
  } finally {
    watcher.close();
  }
  assert(fixture.preparation, 'EX-43: interrupted check ignored trusted preparation');
  assert(controller.signal.aborted, 'Check ended before actual in-flight interruption');
  assert.match(progress, /"unix":true/);
  await afterClosure(fixture, task);
}

/** Require cleanup, immutable artifacts and exact assignment after releasing the Host writer. */
async function afterClosure(fixture: PostgresqlCheckFixture, task: HostTask) {
  await fixture.provider.stopped();
  const before = await fixture.requests.requiredChecks(fixture.caller, fixture.owner.request);
  assert.equal(before.length, 1);
  const result = before[0]!;
  assert.deepEqual(result.assignment, fixture.assignment);
  assert.notDeepEqual(result.outcome, { status: 0 });
  const artifacts = new Map(result.artifacts.map((path) => [path, readFileSync(path, 'utf8')]));
  assert([...artifacts.values()].some((text) => text.includes('"confined":true')));
  assert([...artifacts.keys()].some((path) => path.endsWith('postgresql-preparation.json')));
  assert([...artifacts.keys()].some((path) => path.endsWith('postgresql-cleanup.json')));
  task.close();
  assert.deepEqual(
    await fixture.requests.requiredChecks(fixture.caller, fixture.owner.request),
    before,
  );
  for (const [path, text] of artifacts) assert.equal(readFileSync(path, 'utf8'), text);
  await assert.rejects(fixture.requests.completeRequiredCheck(fixture.owner, result));
}
