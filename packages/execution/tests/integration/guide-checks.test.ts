import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  Architecture,
  stagingOperations,
  landedOperations,
} from '../../../architecture/src/index.js';
import * as execution from '../../src/index.js';
import { git } from '../../src/git.js';
import { CheckCacheFixture, fixtureOperation } from '../fixtures/check-cache.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function tree(task: execution.HostTask, path: string, content = 'new record') {
  const root = task.worktree!;
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  git(root, 'add', '--', path);
  return git(root, 'write-tree');
}

function planner(t: TestContext) {
  const { task } = new CheckCacheFixture(t);
  task.config.planning = 'objective';
  configureChecks(task);
  return task;
}

test('ARC-30 selects the captured guide policy only for the admitted Planner tree', async (t) => {
  const task = planner(t);
  const digest = tree(task, '.arc/objectives/new.md');
  const base = task.config.capture.source.revision;
  const stage = (candidate: string) =>
    execution.stagingAuthority(task, base, new AbortController().signal, candidate);
  assert.deepEqual(execution.candidateChecks(task, digest), ['fixture-check']);
  const authority = await stage(digest);
  assert.deepEqual(stagingOperations(authority), ['fixture-check']);
  assert.deepEqual(landedOperations(authority, 'production'), ['full']);
  const mixed = tree(task, 'fixture.txt', 'changed');
  assert.deepEqual(execution.candidateChecks(task, mixed), ['full']);
  assert.deepEqual(stagingOperations(await stage(mixed)), ['full']);
  assert.deepEqual(execution.candidateChecks(task, digest), ['fixture-check']);
  task.config.planning = undefined;
  assert.deepEqual(execution.candidateChecks(task, digest), ['full']);
  assert.deepEqual(stagingOperations(await stage(digest)), ['full']);
});

test('ARC-30 uses only the exact approved Architect batch, never a prerequisite', async (t) => {
  const { task, proposal, digest } = await approvedBatch(t);
  assert.deepEqual(execution.candidateChecks(task, digest), ['fixture-check']);
  const bad = tree(task, proposal.files[0]!.path, 'different');
  assert.deepEqual(execution.candidateChecks(task, bad), ['full']);
  t.mock.getter(task, 'guide', () => ({
    proposal: { ...proposal, implementation: ['missing-operation'] },
  }));
  assert.deepEqual(execution.candidateChecks(task, digest), ['full']);
});

test('ARC-30 rejects invalid guide bindings and preserves legacy acceptance', (t) => {
  const task = planner(t);
  const digest = tree(task, '.arc/goals/new.md');
  const checks = task.capture.project.checks!;
  for (const guide of [[], ['absent'], ['fixture-check', 'fixture-check']]) {
    checks.guide = guide;
    assert.throws(() => execution.candidateChecks(task, digest), /checks.guide/);
  }
  delete checks.guide;
  assert.deepEqual(execution.candidateChecks(task, digest), ['full']);
});

function configureChecks(task: execution.HostTask) {
  const { capture } = task.config;
  const check = { ...fixtureOperation, tool: 'check' };
  const checks = {
    acceptance: ['full'],
    staging: ['full'],
    production: ['full'],
    guide: ['fixture-check'],
  };
  task.config.capture = {
    ...capture,
    operations: { ...capture.operations, 'fixture-check': check, full: { ...check, id: 'full' } },
    project: { ...capture.project, checks },
  };
  task.capture = task.config.capture;
}

test(
  'ARC-30 runs the pre-edit operation at acceptance and on the landed tree',
  { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' },
  async (t) => {
    const task = planner(t);
    const digest = tree(task, '.arc/goals/record.md');
    const { root, revision } = task.config.capture.source;
    const commit = guideCommit(root, revision, digest);
    const signal = new AbortController().signal;
    const id = execution.candidateChecks(task, digest)[0]!;
    task.capture = {
      ...task.capture,
      operations: {
        ...task.capture.operations,
        [id]: { ...task.capture.operations[id]!, command: '/usr/bin/false' },
      },
    };
    const check = await task.check(id, signal);
    assert.equal(check.command, '/usr/bin/true');
    assert.equal(check.status, 0);
    const authority = await execution.stagingAuthority(task, revision, signal, digest);
    const results = await execution.verifyLandedChecks(task, authority, commit, signal);
    assert.deepEqual(
      results.map(({ id, status }) => [id, status]),
      [['fixture-check', 0]],
    );
  },
);

function guideCommit(root: string, revision: string, digest: string) {
  return git(
    root,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit-tree',
    digest,
    '-p',
    revision,
    '-m',
    'Guide',
  );
}

test('staging recovery reads the verified guide policy without granting a new edit', async (t) => {
  const { task, digest } = await approvedBatch(t);
  const original = task.config.capture;
  const { root, revision, remote } = original.source;
  const landing = guideCommit(root, revision, digest);
  task.config.capture = { ...original, source: { ...original.source, revision: landing } };
  t.mock.method(Architecture.prototype, 'capture', () => original);
  const target = task.config.base;
  task.note({
    gitPublication: {
      remote,
      target,
      expectedTarget: revision,
      reviewedSource: landing,
      landing,
      tree: digest,
    },
  });
  task.note({ gitLandingConfirmed: landing });
  const signal = new AbortController().signal;
  const stage = (tree = digest) => execution.stagingAuthority(task, revision, signal, tree);
  await assert.rejects(stage(), /renewed approval/);
  task.note({
    protectedStagingVerified: { commit: landing, parent: revision, target, tree: digest },
  });
  assert.deepEqual(stagingOperations(await stage()), ['fixture-check']);
  await assert.rejects(stage(tree(task, 'other.txt')), /renewed approval/);
  assert.throws(() => task.guide, /renewed approval/);
});

async function approvedBatch(t: TestContext) {
  const fixture = new AdoptionFixture(t);
  const { task, parent, proposal } = fixture;
  await fixture.approve();
  parent.note({ architectureDelivery: proposal.id });
  task.config.guide = proposal.id;
  configureChecks(task);
  let digest = '';
  for (const file of proposal.files) digest = tree(task, file.path, file.content!);
  return { task, proposal, digest };
}
