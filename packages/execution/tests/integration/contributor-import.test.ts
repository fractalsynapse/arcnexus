import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Journal, Coordination } from '../../../coordination/src/index.js';
import type { GitHub, ContributorPull } from '../../../collaboration/src/index.js';
import { HostTask } from '../../src/index.js';
import type { Capture } from '../../../architecture/src/index.js';
import {
  boundContributor,
  contributorDelta,
  prepareContributor,
} from '../../src/contributor-import.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('the contributor delta records both rename paths and their exact blobs and modes', (t) => {
  const source = new Contribution(t);
  source.git('mv', 'old.txt', 'new.txt');
  const head = source.commit();
  const files = contributorDelta(source.capture, source.base, head);
  assert.deepEqual(files, [
    { path: 'new.txt', owner: 'fixture', before: null, after: source.file(head, 'new.txt') },
    { path: 'old.txt', owner: 'fixture', before: source.file(source.base, 'old.txt'), after: null },
  ]);
});

for (const path of ['AGENTS.md', 'outside.txt']) {
  test(`mixed approved and unsafe delta ${path} cannot be imported`, (t) => {
    const source = new Contribution(t);
    source.add('new.txt');
    source.add(path);
    const head = source.commit();
    assert.throws(() => contributorDelta(source.capture, source.base, head), /cannot import/i);
  });
}

test('an admitted contributor workspace retains the original branch and refuses an advanced head', async (t) => {
  const source = new Contribution(t);
  const { task, pull } = source.host(t);
  const signal = new AbortController().signal;
  const issue = await prepareContributor(task, signal);
  assert.equal(issue, '17');
  await task.setupWorkspace(issue, signal);
  assert.equal(task.branch, pull.branch);
  assert.equal(source.git('rev-parse', 'refs/heads/' + pull.branch), pull.head);
  assert.equal(boundContributor(task)?.tree, pull.tree);
  assert.ok(task.worktree);
  task.cleanup();
  pull.head = 'f'.repeat(40);
  await assert.rejects(task.setupWorkspace(issue, signal), /Contributor PR changed/);
  assert.equal(task.worktree, undefined);
});

/** Exercise committed blob and mode inspection without creating an import worktree. */
class Contribution {
  readonly root = mkdtempSync(join(tmpdir(), 'arc-contribution-'));
  readonly base: string;
  readonly capture: Capture;

  /** Create an isolated Git history with one uniquely owned file. */
  constructor(t: TestContext) {
    t.after(() => rmSync(this.root, { recursive: true, force: true }));
    this.git('init', '-q');
    this.git('config', 'user.name', 'Fixture');
    this.git('config', 'user.email', 'fixture@example.com');
    this.add('old.txt');
    this.base = this.commit();
    this.capture = {
      source: {
        root: this.root,
        revision: this.base,
        remote: 'https://github.com/example/fixture.git',
      },
      project: {},
      components: { fixture: { id: 'fixture', kind: 'plugin', owns: ['old.txt', 'new.txt'] } },
      contracts: [],
    } as unknown as Capture;
  }

  /** Admit actual Git objects through a scoped journal with controlled provider observations. */
  host(t: TestContext) {
    const branch = 'contributor/fix';
    this.git('checkout', '-qb', branch);
    this.add('new.txt');
    const head = this.commit();
    const tree = this.git('rev-parse', 'HEAD^{tree}');
    this.git('checkout', '--detach', '-q', this.base);
    const { task, storage } = this.admit(t, head);
    const pull = this.provider(t, task, { branch, head, tree });
    t.after(() => {
      task.cleanup();
      task.close();
      rmSync(storage, { recursive: true, force: true });
    });
    return { task, pull };
  }

  /** Give the foreign commit its own native attempt and trusted journal session. */
  private admit(t: TestContext, head: string) {
    const storage = mkdtempSync(join(tmpdir(), 'arc-contribution-state-'));
    const remote = this.capture.source.remote;
    const journal = new Coordination(storage).admit(remote, 'Review contributor pull request #27');
    assert(journal instanceof Journal);
    t.mock.getter(journal, 'parallelPublication', () => true);
    const task = new HostTask(
      {
        capture: this.capture,
        common: join(this.root, '.git'),
        executable: '',
        base: 'staging',
        fresh: true,
        storage,
        contributor: { pr: '27', head, principal: 'maintainer' },
      },
      'Verify exact contributor receipt',
      journal,
    );
    return { task, storage };
  }

  /** Supply trusted-shaped GitHub reads while using real retained Git objects. */
  private provider(
    t: TestContext,
    task: HostTask,
    content: Pick<ContributorPull, 'branch' | 'head' | 'tree'>,
  ) {
    const pull = this.pull(content);
    t.mock.method(
      task,
      'provider',
      () =>
        ({
          contributorPullRequest: async () => pull,
          boundPublication: async () => ({
            url: pull.pr,
            target: 'staging',
            state: 'open',
            head: pull.head,
            commit: null,
          }),
          remoteHead: async () => pull.head,
        }) as unknown as GitHub,
    );
    return pull;
  }

  /** Match the provider's canonical issue and immutable branch assertion. */
  private pull(content: Pick<ContributorPull, 'branch' | 'head' | 'tree'>) {
    const repo = 'https://github.com/example/fixture';
    return {
      ...content,
      pr: repo + '/pull/27',
      issue: repo + '/issues/17',
      sourceRepository: repo + '.git',
      base: this.base,
    };
  }

  /** Add regular source bytes to the exact candidate tree. */
  add(path: string) {
    writeFileSync(join(this.root, path), 'test change\n');
    this.git('add', '--', path);
  }

  /** Commit the staged bytes without changing the baseline recorded on the fixture. */
  commit() {
    this.git('commit', '-qm', 'candidate');
    return this.git('rev-parse', 'HEAD');
  }

  /** Independently resolve a path's expected Git blob. */
  file(commit: string, path: string) {
    return { mode: '100644', blob: this.git('rev-parse', commit + ':' + path) };
  }

  /** Operate only on the disposable source history. */
  git(...args: string[]) {
    return execFileSync('/usr/bin/git', args, { cwd: this.root, encoding: 'utf8' }).trim();
  }
}
