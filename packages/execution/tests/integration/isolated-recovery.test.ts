import { git } from '../../src/git.js';
import assert from 'node:assert/strict';
import {
  lstatSync,
  rmSync,
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RecoveredProject } from '../../../verification/tests/fixtures/recovered-project.js';
import { editFingerprint, openContribution, saveCheckpoint } from '../../src/index.js';
export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;
for (const isolated of [false, true, 'automatic'])
  test('EX-11 Git line endings under isolated recovery=' + isolated, async (t) => {
    const project = new RecoveredProject(t);
    const { task } = project;
    const root = task.worktree!;
    if (isolated === 'automatic') project.git(root, 'config', 'core.autocrlf', 'true');
    else writeFileSync(join(root, '.gitattributes'), 'eol.txt text eol=crlf\n');
    writeFileSync(join(root, 'eol.txt'), 'converted\n');
    if (isolated) trial(project, 'ordinary');
    project.commit(root, 'attributes');
    const space = openContribution(task, { id: 'ordinary', owner: 'work' });
    assert.equal(readFileSync(join(space.path, 'eol.txt'), 'utf8'), 'converted\r\n');
    await space.run(async () => assert.equal(space.verifiedHead(), space.head()));
    if (isolated) {
      project.git(space.path, 'update-index', '--skip-worktree', 'eol.txt');
      writeFileSync(join(space.path, 'eol.txt'), 'converted\n');
      assert.throws(() => space.verifiedHead(), /Unrecorded/);
    }
  });
function trial({ task }: RecoveredProject, id: string) {
  Object.assign(task.config, { localExploration: {} });
  task.note({
    milestoneTiming: {
      phase: 'trial',
      node: id,
      evidence: 'recovery',
      answer: { ordinal: 1 },
    },
  });
}
test('EX-11 redispatch after trial acknowledgement admits only recorded interrupted edits', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'recovered', owner: 'work' };
  const space = openContribution(task, node);
  trial(project, node.id);
  const path = 'checked.txt';
  await space.run(async () => {
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content: 'authorized\n' }]);
  });
  const file = join(space.path, path);
  const resume = () => openContribution(task, node).run(async () => readFileSync(file, 'utf8'));
  writeFileSync(file, 'foreign');
  await assert.rejects(resume(), /Unrecorded/);
  project.git(space.path, 'add', path);
  writeFileSync(file, 'authorized\n');
  await assert.rejects(resume(), /Unrecorded/);
  project.git(space.path, 'restore', '--staged', path);
  const attributes = join(project.directory, 'attributes');
  writeFileSync(attributes, 'checked.txt text eol=crlf\n');
  project.git(task.worktree!, 'config', 'core.attributesFile', attributes);
  assert.equal(await resume(), 'authorized\n');
});

test('EX-11 ignored local files cannot reach a resumed steward', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const space = openContribution(task, { id: 'audit', owner: 'work' });
  trial(project, 'audit');
  const excludes = join(project.directory, 'ignore');
  writeFileSync(excludes, '.env\n');
  project.git(space.path, 'config', 'core.excludesFile', excludes);
  writeFileSync(join(space.path, '.env'), 'unrecorded');
  assert.throws(() => space.verifiedHead(), /ignored/i);
  let ran = false;
  await assert.rejects(
    space.run(async () => {
      ran = true;
    }),
    /ignored/i,
  );
  assert(!ran);
});

for (const flag of ['--assume-unchanged', '--skip-worktree'])
  test('EX-11 refuse tracked bytes omitted by Git status ' + flag, async (t) => {
    const project = new RecoveredProject(t);
    const space = openContribution(project.task, { id: 'receipt', owner: 'work' });
    trial(project, 'receipt');
    assert.equal(space.verifiedHead(), space.head());
    project.git(space.path, 'update-index', flag, 'checked.txt');
    writeFileSync(join(space.path, 'checked.txt'), 'unrecorded');
    assert.equal(project.git(space.path, 'status', '--porcelain'), '');
    assert.throws(() => space.verifiedHead(), /Unrecorded/);
    await assert.rejects(
      space.run(async () => {}),
      /Unrecorded/,
    );
  });

test('EX-5 isolated recovery rejects a tracked symlink', (t) => {
  const project = new RecoveredProject(t);
  const root = project.task.worktree!;
  symlinkSync('checked.txt', join(root, 'link'));
  project.commit(root, 'link');
  const space = openContribution(project.task, { id: 'links', owner: 'work' });
  assert.throws(() => space.verifiedHead(true), /Unrecorded/);
});

test('EX-11 ordinary redispatch with an integrated prerequisite refuses foreign edits', async (t) => {
  const { task } = new RecoveredProject(t);
  const node = { id: 'consumer', owner: 'work', dependsOn: ['provider'] };
  const workspace = openContribution(task, node);
  const head = workspace.head();
  task.note({
    milestoneIntegrated: { node: 'provider', head },
    milestoneClosed: { id: 'provider', checkpoint: head },
  });
  assert.equal(openContribution(task, node).head(), head);
  const projectRoot = task.capture.source.root;
  git(projectRoot, 'config', 'filter.unused.clean', 'cat');
  await openContribution(task, node).run(async () => {});
  git(projectRoot, 'config', '--unset', 'filter.unused.clean');
  writeFileSync(join(workspace.path, 'checked.txt'), 'unrecorded');
  let exposed = false;
  await assert.rejects(
    openContribution(task, node).run(async () => {
      exposed = true;
    }),
    /unrecorded/i,
  );
  assert(!exposed);
});

test('EX-11 disabling text conversion forbids a hidden line-ending rewrite', (t) => {
  const project = new RecoveredProject(t);
  const root = project.task.worktree!;
  writeFileSync(join(root, '.gitattributes'), 'literal.txt -text eol=crlf\n');
  writeFileSync(join(root, 'literal.txt'), 'exact\n');
  project.commit(root, 'literal');
  const space = openContribution(project.task, { id: 'literal', owner: 'work' });
  assert.equal(readFileSync(join(space.path, 'literal.txt'), 'utf8'), 'exact\n');
  project.git(space.path, 'update-index', '--skip-worktree', 'literal.txt');
  writeFileSync(join(space.path, 'literal.txt'), 'exact\r\n');
  assert.throws(() => space.verifiedHead(true), /Unrecorded/);
});

test('EX-11 delivered prerequisites never run a clean filter on interrupted edits', async (t) => {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'edit', owner: 'work', dependsOn: ['parent'] };
  const space = openContribution(task, node);
  const head = space.head();
  task.note({
    milestoneIntegrated: { node: 'parent', head },
    milestoneClosed: { id: 'parent', checkpoint: head },
  });
  await space.run(async () => {
    const path = 'checked.txt';
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content: 'authorized' }]);
  });
  const marker = join(project.directory, 'marker');
  const attrs = join(project.directory, 'attrs');
  writeFileSync(attrs, 'checked.txt filter=trial\n');
  project.git(space.path, 'config', 'core.attributesFile', attrs);
  project.git(space.path, 'config', 'filter.trial.clean', 'touch ' + marker + '; cat');
  await assert.rejects(
    openContribution(task, node).run(async () => {}),
    /filter/i,
  );
  assert(!existsSync(marker));
});

for (const path of ['checked.txt', '.gitattributes'])
  test(
    'EX-11 replay admitted conversion state before and after checkpoint for ' + path,
    async (t) => {
      const project = new RecoveredProject(t);
      const { task } = project;
      const node = { id: 'author', owner: 'work' };
      const rule = 'baseline.txt text eol=crlf\n';
      if (path === 'checked.txt') {
        writeFileSync(join(task.worktree!, '.gitattributes'), 'checked.txt text eol=crlf\n');
        project.git(task.worktree!, 'rm', 'checked.txt');
        project.commit(task.worktree!, 'new file policy');
      }
      const space = openContribution(task, node);
      trial(project, node.id);
      const resume = () =>
        openContribution(task, node).run(async () => readFileSync(join(space.path, path), 'utf8'));
      const content = path === 'checked.txt' ? 'authorized\n' : rule;
      await space.run(async () => {
        const expected = editFingerprint(space.path, task.capture, node.owner, path);
        task.edits(node.owner, 'implementation', [{ path, expected, content }]);
      });
      assert.equal(await resume(), content);
      await space.run(async () => assert(saveCheckpoint(task)));
      assert.equal(await resume(), content);
      writeFileSync(
        join(space.path, path === 'checked.txt' ? path : 'baseline.txt'),
        path === 'checked.txt' ? 'authorized\r\n' : 'Original staging bytes\r\n',
      );
      await assert.rejects(resume(), /Unrecorded/);
    },
  );

async function checkpointForRestore(t: import('node:test').TestContext) {
  const project = new RecoveredProject(t);
  const { task } = project;
  const node = { id: 'copy', owner: 'work' };
  const space = openContribution(task, node);
  trial(project, node.id);
  const path = 'checked.txt';
  await space.run(async () => {
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content: 'authorized\n' }]);
    assert(saveCheckpoint(task));
  });
  return { task, node, space, path };
}

async function interruptedRegistration(t: import('node:test').TestContext, stage: string) {
  const { task, node, space, path } = await checkpointForRestore(t);
  const root = task.capture.source.root;
  const head = space.head();
  git(root, 'worktree', 'remove', space.path);
  git(root, 'config', 'core.autocrlf', 'true');
  task.note({ contributionBranch: space.branch, materializationIntent: head });
  const flags = stage === 'rendered' ? [] : ['--no-checkout'];
  if (stage === 'empty') mkdirSync(space.path);
  else git(root, 'worktree', 'add', ...flags, space.path, space.branch);
  if (stage === 'unborn')
    writeFileSync(
      git(space.path, 'rev-parse', '--path-format=absolute', '--git-path', 'HEAD'),
      space.head().replace(/./g, '0') + '\n',
    );
  if (stage === 'initializing' || stage === 'unborn')
    git(root, 'worktree', 'lock', '--reason', 'initializing', space.path);
  const lock =
    stage === 'lock'
      ? git(space.path, 'rev-parse', '--path-format=absolute', '--git-path', 'index') + '.lock'
      : '';
  if (stage === 'lock') writeFileSync(lock, 'unrelated');
  return { task, node, space, path, lock, head };
}

for (const stage of ['registered', 'rendered', 'lock', 'empty', 'initializing', 'unborn'])
  test('EX-11 reconcile missing checkout after interruption at ' + stage, async (t) => {
    const { task, node, space, path, lock, head } = await interruptedRegistration(t, stage);
    const resume = () =>
      openContribution(task, node).run(async () => readFileSync(join(space.path, path), 'utf8'));
    if (lock) {
      assert.throws(resume, /lock/i);
      assert.equal(readFileSync(lock, 'utf8'), 'unrelated');
      assert(!existsSync(join(space.path, path)));
      rmSync(lock);
    }
    assert.equal(await resume(), 'authorized\r\n');
    assert.equal(await resume(), 'authorized\r\n');
    assert.equal(
      task
        .observations<{ contributionMaterialized?: string }>()
        .filter((e) => e.contributionMaterialized === head).length,
      1,
    );
  });

async function normalizedWrite(t: import('node:test').TestContext, reverse = false) {
  const project = new RecoveredProject(t);
  const { task } = project;
  if (reverse) {
    const attributes = join(project.directory, 'attributes');
    writeFileSync(attributes, 'checked.txt text eol=lf\n');
    project.git(task.worktree!, 'config', 'core.attributesFile', attributes);
  } else project.git(task.worktree!, 'config', 'core.autocrlf', 'true');
  const node = { id: 'normal', owner: 'work' };
  const space = openContribution(task, node);
  trial(project, node.id);
  const path = 'checked.txt';
  const file = join(space.path, path);
  const original = readFileSync(file, 'utf8');
  const content = reverse ? original.replaceAll('\n', '\r\n') : original.replaceAll('\r\n', '\n');
  assert.notEqual(original, content);
  const resume = () => openContribution(task, node).run(async () => readFileSync(file, 'utf8'));
  writeFileSync(file, content);
  git(space.path, 'add', path);
  await assert.rejects(resume(), /Unrecorded/);
  writeFileSync(file, original);
  return { task, node, space, content, path, resume };
}

for (const stop of ['single', 'multiple', 'intent', 'reverse'])
  test('EX-11 Git-clean normalized bytes require the exact checked edit ' + stop, async (t) => {
    const { task, node, space, content, path, resume } = await normalizedWrite(
      t,
      stop === 'reverse',
    );
    await space.run(async () => {
      const write = (value: string) =>
        task.edits(node.owner, 'implementation', [
          {
            path,
            expected: editFingerprint(space.path, task.capture, node.owner, path),
            content: value,
          },
        ]);
      if (stop === 'multiple') write('intermediate');
      if (stop === 'intent') {
        const note = task.note.bind(task);
        t.mock.method(task, 'note', (event: Record<string, unknown>) => {
          if (event.edits) throw Error('interruption');
          note(event);
        });
        assert.throws(() => write(content), /interruption/);
      } else write(content);
    });
    git(space.path, 'add', path);
    assert.equal(git(space.path, 'status', '--porcelain'), '');
    assert.equal(await resume(), content);
  });

test('EX-11 redispatch preserves the real index and accepts converted dirty edits', async (t) => {
  const { task, node, space, path } = await normalizedWrite(t);
  const content = 'changed text\n';
  await space.run(async () => {
    const expected = editFingerprint(space.path, task.capture, node.owner, path);
    task.edits(node.owner, 'implementation', [{ path, expected, content }]);
  });
  const index = git(space.path, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  const before = readFileSync(index);
  await openContribution(task, node).run(async () => {
    assert.deepEqual(readFileSync(index), before);
    assert(saveCheckpoint(task));
  });
});
test('EX-11 receipt history follows a changed supplier path', async (t) => {
  const { task, node, space, path } = await normalizedWrite(t);
  const normalize = () =>
    space.run(async () => {
      const expected = editFingerprint(space.path, task.capture, node.owner, path);
      const content = readFileSync(join(space.path, path), 'utf8').replaceAll('\r\n', '\n');
      task.edits(node.owner, 'implementation', [{ path, expected, content }]);
      git(space.path, 'add', path);
    });
  await normalize();
  const parent = space.head();
  writeFileSync(join(space.path, path), 'supplier\r\n');
  git(space.path, 'add', path);
  git(space.path, 'commit', '-m', 'supplier');
  task.note({
    contributionBranch: space.branch,
    contributionCheckpoint: { parent, head: space.head() },
    dependencyIntent: { head: space.head() },
  });
  task.note({ contributionBranch: space.branch, dependencyApplied: space.head() });
  await normalize();
  await openContribution(task, node).run(async () =>
    assert.equal(readFileSync(join(space.path, path), 'utf8'), 'supplier\n'),
  );
});

for (const separate of [false, true])
  test(
    'EX-11 retain normalized checked text across checkpoints, unrelated=' + separate,
    async (t) => {
      const { task, node, space, path, resume, content } = await normalizedWrite(t, true);
      const edit = (file: string, value: string) =>
        space.run(async () => {
          const expected = editFingerprint(space.path, task.capture, node.owner, file);
          task.edits(node.owner, 'implementation', [{ path: file, expected, content: value }]);
        });
      if (separate) {
        await edit(path, content);
        git(space.path, 'add', path);
        await edit('baseline.txt', 'different');
        await space.run(async () => assert(saveCheckpoint(task)));
      }
      const changed = separate ? 'revised\n' : 'revised\r\n';
      await edit(path, changed);
      assert.equal(await resume(), changed);
      await space.run(async () => assert(saveCheckpoint(task)));
      assert.equal(await resume(), changed);
    },
  );

async function incompleteWrite({
  space,
  task,
  node,
  path,
}: Awaited<ReturnType<typeof normalizedWrite>>) {
  await space.run(async () =>
    task.note({
      owner: node.owner,
      authority: task.capture.source.revision,
      editIntent: [
        {
          path,
          before: editFingerprint(space.path, task.capture, node.owner, path),
          after: 'never-applied',
        },
      ],
    }),
  );
}

for (const phase of ['overwrite', 'staged', 'intent'])
  test('EX-11 checkpoint actual bytes ' + phase, async (t) => {
    const fixture = await normalizedWrite(t, true);
    const { task, node, space, path, resume } = fixture;
    const file = join(space.path, path);
    const write = (content: string) =>
      space.run(async () => {
        const expected = editFingerprint(space.path, task.capture, node.owner, path);
        task.edits(node.owner, 'implementation', [{ path, expected, content }]);
      });
    await write('first\r\n');
    if (phase === 'staged') {
      git(space.path, 'add', path);
      assert.equal(await resume(), 'first\r\n');
      await write('second\r\n');
    }
    if (phase === 'intent') await incompleteWrite(fixture);
    await space.run(async () => assert(saveCheckpoint(task)));
    const retained = readFileSync(file, 'utf8');
    assert.equal(await resume(), retained);
    writeFileSync(file, retained.replaceAll('\r\n', '\n'));
    await assert.rejects(resume(), /Unrecorded/);
    writeFileSync(file, retained);
    assert.equal(await resume(), retained);
  });

test('EX-11 index is published with a single name before restoration acknowledgement', async (t) => {
  const { task, node, space } = await interruptedRegistration(t, 'registered');
  const note = task.note.bind(task);
  const hook = t.mock.method(task, 'note', (event: Record<string, unknown>) => {
    if (event.contributionMaterialized) throw Error('worker lost');
    note(event);
  });
  assert.throws(() => openContribution(task, node), /worker lost/);
  hook.mock.restore();
  const index = git(space.path, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  assert.equal(lstatSync(index).nlink, 1);
  assert.equal(openContribution(task, node).verifiedHead(), space.head());
});
