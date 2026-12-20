import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CheckCacheFixture } from '../fixtures/check-cache.js';
import { openProject } from '../../../architecture/src/index.js';
import { Shell } from '../../../shell/src/index.js';
import { confinedBash } from '../../src/index.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
const binary = '/usr/bin/bash';
function bashVersion() {
  return execFileSync(binary, ['-c', 'printf %s "$BASH_VERSION"'], { encoding: 'utf8' });
}

function workspaceFor(t: TestContext) {
  const workspace = mkdtempSync(join(tmpdir(), 'arc-bash-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  return workspace;
}

const grants = {
  commands: ['printf', 'rg', 'bash'],
  scripts: [],
  environment: 'test',
  verification: [],
};

test(
  'SH-2 native Bash isolates temporary scripts, dependencies and persistent source',
  native,
  async (t) => {
    const workspace = workspaceFor(t);
    const file = join(workspace, 'source');
    writeFileSync(file, 'original');
    const version = bashVersion();
    const runtime = { workspace, version, executables: ['rg'], signal: t.signal };
    const shell = new Shell().bind(grants, await confinedBash(runtime));
    const run = (exec: string) => shell({ action: 'bash', exec });
    const result = await run(
      'printf "%s" "rg original source" > /tmp/test && bash /tmp/test | rg original',
    );
    assert.deepEqual(result, { status: 0, stdout: 'original\n', stderr: '' });
    assert.match(
      JSON.stringify(await run('printf changed > source')),
      /Read-only|Permission denied/,
    );
    assert.match(
      JSON.stringify(await run("bash -c 'unauthorized; /usr/bin/id'")),
      /not found|No such file/,
    );
    assert.equal(readFileSync(file, 'utf8'), 'original');
    await assert.rejects(confinedBash({ ...runtime, version: 'wrong' }), /Bash version/);
    await assert.rejects(
      confinedBash({ ...runtime, executables: ['unavailable-program'] }),
      /unavailable-program/,
    );
  },
);

test(
  'SH-3 a reusable command runs the approved TypeScript bytes and ignores the working copy',
  native,
  async (t) => {
    const workspace = workspaceFor(t);
    const name = 'inspect-project';
    writeFileSync(join(workspace, name), 'throw new Error("unapproved")');
    const version = bashVersion();
    const command = { name, source: 'const observed: string = "approved"; console.log(observed);' };
    const runtime = {
      workspace,
      version,
      executables: ['node'],
      signal: t.signal,
      scripts: [command],
    };
    const run = await confinedBash(runtime);
    command.source = 'throw new Error("modified")';
    const result = await run(name);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'approved\n');
    await assert.rejects(confinedBash({ ...runtime, executables: [] }), /node/);
  },
);

test(
  'SH-2 trusted commands authorize the final argv even inside temporary programs',
  native,
  async (t) => {
    const workspace = workspaceFor(t);
    const version = bashVersion();
    const calls: string[][] = [];
    const services = new Map([
      [
        'fixture diff',
        async (args: string[]) => {
          calls.push(args);
          return { stdout: 'changed\n', stderr: 'diagnostic\n', status: 1 };
        },
      ],
    ]);
    const run = await confinedBash({
      workspace,
      version,
      signal: t.signal,
      executables: ['fixture diff'],
      services,
    });
    services.clear();
    const result = await run('fixture diff "two words"');
    assert.deepEqual(result, { status: 1, stdout: 'changed\n', stderr: 'diagnostic\n' });
    const refused = await run("bash -c 'fixture status'");
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /not authorized/);
    assert.deepEqual(calls, [['two words']]);
  },
);

test(
  'SH-2 scoped Git history refuses revision overrides and indirect writes',
  native,
  async (t) => {
    const fixture = new CheckCacheFixture(t);
    execFileSync('/usr/bin/git', ['remote', 'add', 'origin', 'https://example.com/history.git'], {
      cwd: fixture.source,
    });
    const source = openProject(fixture.source);
    const workspace = mkdtempSync(join(fixture.base, 'snapshot-'));
    const runtime = {
      version: bashVersion(),
      workspace,
      executables: ['git log'],
      signal: t.signal,
    };
    await assert.rejects(confinedBash(runtime), /captured Git history/);
    const run = await confinedBash({ ...runtime, source });
    const observed = await run('git log -- fixture.txt');
    assert.equal(observed.status, 0, observed.stderr);
    assert.match(observed.stdout, new RegExp(source.revision));
    for (const command of ['git log --all', 'git log --output=bad', "bash -c 'git reset --hard'"]) {
      const denied = await run(command);
      assert.notEqual(denied.status, 0);
      assert.match(denied.stderr, /Unavailable|not authorized/);
    }
  },
);

async function probe(t: TestContext) {
  const workspace = workspaceFor(t);
  const calls: string[][] = [];
  const result = '雪\n\0\\c\\n';
  const services = new Map([
    [
      'arc-probe',
      async (args: string[]) => {
        calls.push(args);
        return {
          stdout: args[0] === 'second' ? result : args[0] + '\n',
          stderr: result,
          status: 0,
        };
      },
    ],
  ]);
  const run = await confinedBash({
    workspace,
    signal: t.signal,
    version: bashVersion(),
    executables: [...services.keys()],
    services,
  });
  return { calls, result, run };
}

test(
  'SH-2 service pipelines preserve empty arguments, Unicode, NUL output and grant no node',
  native,
  async (t) => {
    const { calls, result, run } = await probe(t);
    const output = await run("arc-probe first '' 'two words' | arc-probe second --stdin");
    assert.deepEqual(calls, [
      ['first', '', 'two words'],
      ['second', 'first\n'],
    ]);
    assert.deepEqual(output, { stdout: result, stderr: result + result, status: 0 });
    assert.notEqual((await run("bash -c 'node -v'")).status, 0);
    assert.equal((await run('arc-probe left | arc-probe right')).stdout, 'right\n');
    assert.deepEqual(calls.slice(2).sort(), [['left'], ['right']]);
  },
);

test('SH-2 invalid text never reaches a trusted service', native, async (t) => {
  const { calls, run } = await probe(t);
  assert.notEqual((await run("printf '\\0' | arc-probe --stdin")).status, 0);
  await assert.rejects(run("arc-probe $'\\xff'"), /UTF-8/i);
  assert.deepEqual(calls, []);
});

test('SH-3 a command client named node cannot provision TypeScript', native, async (t) => {
  const services = new Map([['node', async () => ({ status: 0, stderr: '', stdout: '' })]]);
  await assert.rejects(
    confinedBash({
      workspace: workspaceFor(t),
      signal: t.signal,
      version: bashVersion(),
      executables: ['node'],
      services,
      scripts: [{ name: 'inspect-project', source: 'console.log("approved");' }],
    }),
    /node runtime/,
  );
});

test(
  'SH-2 Git diff compares exported tracked bytes to the captured revision only',
  native,
  async (t) => {
    const fixture = new CheckCacheFixture(t);
    const cwd = fixture.source;
    const git = (...args: string[]) =>
      execFileSync('/usr/bin/git', args, { cwd, encoding: 'utf8' });
    git('remote', 'add', 'origin', 'https://example.com/diff.git');
    const source = openProject(cwd);
    const workspace = workspaceFor(t);
    writeFileSync(join(workspace, 'fixture.txt'), 'snapshot');
    writeFileSync(join(workspace, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(workspace, 'private.txt'), 'untracked');
    writeFileSync(join(cwd, 'fixture.txt'), 'unrelated');
    git('add', 'fixture.txt');
    const before = git('write-tree');
    const executables = ['git diff', 'sort'];
    const runtime = { workspace, source, version: bashVersion(), executables, signal: t.signal };
    const services = new Map([['git diff', async () => assert.fail()]]);
    await assert.rejects(confinedBash({ ...runtime, services }), /conflicting/);
    const run = await confinedBash(runtime);
    const summary = await run('git diff --stat && git diff --name-only | sort');
    assert.equal(summary.status, 0, summary.stderr);
    assert.match(summary.stdout, /1 file changed.*\nfixture\.txt\n$/);
    const patch = await run('git diff -- fixture.txt');
    assert.match(patch.stdout, /-original[\s\S]*\+snapshot/);
    assert.match((await run('git diff --help')).stdout, /--stat/);
    for (const args of ['HEAD', '--output=bad', '--no-index', '-- ../other', '-- .git/config'])
      assert.notEqual((await run('git diff ' + args)).status, 0);
    assert.equal(git('write-tree'), before);
  },
);

test('ARC-25 the approved guest parser checks scripts without running them', native, async (t) => {
  const runtime = {
    workspace: workspaceFor(t),
    version: bashVersion(),
    executables: ['node'],
    signal: t.signal,
  };
  const name = 'inspect-project';
  const script = (source: string) => confinedBash({ ...runtime, scripts: [{ name, source }] });
  const run = await script('throw new Error("only when called");');
  assert.match((await run(name)).stderr, /only when called/);
  for (const source of ['const value: string = ;', 'enum Setting { Default }'])
    await assert.rejects(script(source), /Unavailable project script: inspect-project/);
});
