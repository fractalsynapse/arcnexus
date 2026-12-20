import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Architecture, Capture } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { Execution } from '../../src/execution.js';
import { HostTask } from '../../src/index.js';
import { refinementCaptureBindings } from '../fixtures/refinement-capture.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const remote = 'https://github.com/example/refinement.git';

/** Provide real Git and SQLite boundaries with a controlled captured authority. */
function fixture(t: TestContext, historical = false) {
  const directory = mkdtempSync(join(tmpdir(), 'execution-refine-admission-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'project');
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-b', 'staging');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(root, 'baseline'), 'baseline\n');
  git('add', '.');
  git('commit', '-m', 'baseline');
  git('remote', 'add', 'origin', root);
  writeBindings(root);
  const capture = authority(root, git('rev-parse', 'HEAD'), historical);
  const architecture = {
    capture: (_root: string, revision?: string) =>
      revision ? authority(root, revision, historical) : capture,
  } as unknown as Architecture;
  const storage = join(directory, 'state');
  const coordination = new Coordination(storage);
  return {
    root,
    coordination,
    execution: new Execution(architecture, coordination, storage),
    advance: () => advance(root, git),
  };
}

/** Keep the fixture executable binding separate from committed project data. */
function writeBindings(root: string) {
  writeFileSync(
    join(root, '.git', 'bindings.yaml'),
    `schemaVersion: 1\ntools:\n  codex: ${process.execPath}\n`,
  );
}

/** Move the real staging branch after the parent has been admitted. */
function advance(root: string, git: (...args: string[]) => string) {
  writeFileSync(join(root, 'baseline'), 'new staging\n');
  git('add', '.');
  git('commit', '-m', 'new staging');
  return git('rev-parse', 'HEAD');
}

/** Describe the captured authority for the real staging fixture. */
function authority(root: string, revision: string, historical: boolean): Capture {
  const { actors, components } = refinementCaptureBindings();
  if (historical)
    for (const component of Object.values(components))
      Reflect.deleteProperty(component, 'activityFlow');
  return {
    source: {
      root,
      revision,
      remote,
      paths: [],
      read: () => '',
    },
    project: {
      ...actors,
      delivery: { baseBranch: 'staging', protectedBranch: 'main' },
      checks: { acceptance: ['fixture'] },
      bindings: '.git/bindings.yaml',
    },
    components,
  } as unknown as Capture;
}

test('incomplete historical authority preserves journal evidence without resuming execution', async (t) => {
  const { root, execution, coordination } = fixture(t, true);
  const signal = new AbortController().signal;
  const input = { directory: root, goal: 'Retain historical engineering work' };
  const fresh = await execution.admit(input, signal);
  assert.deepEqual(fresh, {
    kind: 'invalid',
    reason:
      'Admission requires explicit component activity flows. Update the project catalog first.',
    evidence: [],
  });
  assert.equal(coordination.admit(remote, input.goal, false), undefined);

  const prior = coordination.admit(remote, input.goal);
  assert('record' in prior);
  const position = { completed: 0, activities: { first: 1 } };
  prior.record({ position });
  prior.finish({ kind: 'cancelled', reason: 'Retained historical interruption', evidence: [] });
  prior.close();
  const resumed = await execution.admit(input, signal);
  if (resumed instanceof HostTask) resumed.close();
  assert.deepEqual(resumed, fresh);
  const retained = coordination.admit(remote, input.goal, false);
  assert(retained && 'record' in retained);
  t.after(() => retained.close());
  assert.equal(retained.taskID, prior.taskID);
  assert(retained.timeline().some((event) => isDeepStrictEqual(event.observation, { position })));
});

test('refinement root resumes unfinished identity and starts fresh after completion', async (t) => {
  const { root, execution } = fixture(t);
  const signal = new AbortController().signal;
  const input = {
    directory: root,
    goal: 'Continuous refinement',
    scope: 'refine',
  };
  const first = await execution.admit(input, signal);
  assert(first instanceof HostTask);
  first.finish({ kind: 'cancelled', reason: 'interrupted', evidence: [] });
  first.close();
  const resumed = await execution.admit(input, signal);
  assert(resumed instanceof HostTask);
  assert.equal(resumed.taskID, first.taskID);
  Reflect.apply(resumed.finish, resumed, [{ kind: 'refined', evidence: [] }]);
  resumed.close();
  const next = await execution.admit(input, signal);
  assert(next instanceof HostTask);
  t.after(() => next.close());
  assert.notEqual(next.taskID, first.taskID);
  Reflect.apply(next.finish, next, [{ kind: 'refined', evidence: [] }]);
});

test('sequential children share the refinement writer while competing roots are refused', async (t) => {
  const { root, execution } = fixture(t);
  const signal = new AbortController().signal;
  const input = {
    directory: root,
    goal: 'Continuous refinement',
    scope: 'refine',
  };
  const parent = await execution.admit(input, signal);
  assert(parent instanceof HostTask);
  t.after(() => parent.close());
  for (const phase of ['Plan', 'Architect', 'Goal']) {
    const child = await execution.admit(
      { directory: root, goal: phase, scope: phase },
      signal,
      parent,
    );
    assert(child instanceof HostTask);
    const competing = await execution.admit({ directory: root, goal: 'Competing task' }, signal);
    assert(!(competing instanceof HostTask));
    assert.equal(competing.kind, 'invalid');
    assert.match(competing.reason, /Active goal: Continuous refinement/);
    child.finish({ kind: 'cancelled', reason: 'interrupted', evidence: [] });
    child.close();
  }
  parent.finish({ kind: 'cancelled', reason: 'interrupted', evidence: [] });
});

test('each child admits the current staging revision under the retained parent writer', async (t) => {
  const { root, execution, advance } = fixture(t);
  const signal = new AbortController().signal;
  const input = {
    directory: root,
    goal: 'Continuous refinement',
    scope: 'refine',
  };
  const parent = await execution.admit(input, signal);
  assert(parent instanceof HostTask);
  t.after(() => parent.close());
  const revision = advance();
  const child = await execution.admit(
    { directory: root, goal: 'Plan', scope: 'plan' },
    signal,
    parent,
  );
  assert(child instanceof HostTask);
  assert.equal(child.capture.source.revision, revision);
  child.finish({ kind: 'cancelled', reason: 'interrupted', evidence: [] });
  child.close();
  parent.finish({ kind: 'cancelled', reason: 'interrupted', evidence: [] });
});
