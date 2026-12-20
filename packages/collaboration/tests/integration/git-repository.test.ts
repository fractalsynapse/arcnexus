import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Context } from 'cordis';
import {
  bareWorkRefs,
  journalChangeReview,
  journalWorkTracker,
  gitRepositoryPlugin,
  type GitPublication,
} from '../../src/index.js';

export const suite = { owner: 'collaboration', level: 'integration', tags: ['git'] } as const;

test('the reviewed landing identity can be prepared again and proved on staging ancestry', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'push');
  const reviewed = fixture.intent('reviewed');
  const landing = await fixture.prepare(reviewed);
  assert.equal(await fixture.prepare(reviewed), landing);
  const prepared = { ...reviewed, landing };
  assert.equal(await fixture.observes(prepared), false);
  assert.deepEqual(await fixture.publish(prepared), { kind: 'published', commit: landing });
  const next = fixture.intent('next', landing);
  fixture.install('staging', next.reviewedSource);
  assert.equal(fixture.head('staging'), next.reviewedSource);
  assert.equal(await fixture.observes(prepared), true);
  const reopened = fixture.emptyWorkspace();
  assert.equal(await fixture.observes(prepared, reopened), true);
  assert.equal(await fixture.observes({ ...prepared, tree: next.tree }, reopened), false);
});

test('the trusted publisher reconstructs the exact retained commit in its own object store', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'bare');
  const reviewed = fixture.intent('publish from fenced receipt');
  const landing = await fixture.prepare(reviewed);
  fixture.install('reviewed', reviewed.reviewedSource);
  assert.equal((await fixture.publishRetained(reviewed)).kind, 'refused');
  assert.equal(fixture.head('staging'), reviewed.expectedTarget);
  const prepared = { ...reviewed, landing };
  assert.deepEqual(await fixture.publishRetained(prepared), { kind: 'published', commit: landing });
  assert.equal(fixture.head('staging'), landing);
});

test('bare work refs and journal records retain the same identity through Git delivery', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'bare');
  const intent = fixture.intent('work with an internal review');
  const observed: unknown[] = [];
  const journal = {
    run: 27,
    events: () => observed,
    record: (event: unknown) => observed.push(event),
  };
  const tracker = journalWorkTracker(journal);
  const work = await tracker.open('Work item summary', 'task', 'goal', 'Subject');
  assert.deepEqual(await journalWorkTracker(journal).find('task', 'goal'), work);
  const branch = work.id + '-task';
  const repository = fixture.workRefs(intent.remote);
  await assert.rejects(
    fixture.checkpoint(repository, 'staging', intent.reviewedSource),
    /protected Git branch/,
  );
  await fixture.checkpoint(repository, branch, intent.reviewedSource);
  const review = journalChangeReview(journal, repository);
  await completeNativeReview(fixture, review, branch, intent);
  assert.equal(fixture.head('main'), intent.expectedTarget);
});

async function completeNativeReview(
  fixture: GitPublicationFixture,
  review: ReturnType<typeof journalChangeReview>,
  branch: string,
  intent: GitPublication,
) {
  const url = await review.pull('staging', branch, 'Title', 'Description');
  assert.equal((await review.publication(branch))?.head, intent.reviewedSource);
  assert.equal((await fixture.publish(intent)).kind, 'published');
  const closed = await review.documentPublication({
    url,
    source: intent.reviewedSource,
    target: 'staging',
    landing: intent.landing,
  });
  assert.equal(closed.state, 'closed');
  assert.equal((await review.boundPublication(url)).commit, intent.landing);
}

test('a Git lease advances only the exact reviewed baseline and preserves the winner', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'push');
  const first = fixture.intent('first');
  const second = fixture.intent('second');
  assert.deepEqual(await fixture.publish(first), { kind: 'published', commit: first.landing });
  assert.deepEqual(await fixture.publish(second), {
    kind: 'stale',
    branch: 'staging',
    observed: first.landing,
  });
  assert.equal(fixture.head('staging'), first.landing);
});

test('competing Git publications cannot both update the same reviewed base', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'push');
  const first = fixture.intent('first contender');
  const second = fixture.intent('second contender');
  const results = await Promise.all([fixture.publish(first), fixture.publish(second)]);
  const landed = results.filter((result) => result.kind === 'published');
  assert.equal(landed.length, 1);
  assert.equal(landed[0]!.commit, fixture.head('staging'));
  assert.equal(results.find((result) => result.kind !== 'published')?.kind, 'stale');
});

for (const kind of ['bare', 'push'] as const) {
  test(`a symbolic staging reference cannot redirect a ${kind} update to main`, async (t) => {
    const fixture = await GitPublicationFixture.create(t, kind);
    const intent = fixture.intent('candidate');
    fixture.alias('staging', 'main');
    assert.equal((await fixture.publish(intent)).kind, 'refused');
    assert.equal(fixture.head('main'), intent.expectedTarget);
  });
}

test('a bare Git transaction refuses a moved contributor branch and can land its authorized successor', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'bare');
  const intent = fixture.intent('contribution');
  const contributor = { remote: intent.remote, branch: 'contributor' };
  const advanced = fixture.intent('advance', intent.reviewedSource);
  fixture.install(contributor.branch, advanced.reviewedSource);
  assert.deepEqual(await fixture.publish({ ...intent, contributor }), {
    kind: 'stale',
    branch: contributor.branch,
    observed: advanced.reviewedSource,
  });
  assert.equal(fixture.head('staging'), intent.expectedTarget);
  const accepted = { ...advanced, contributor };
  assert.deepEqual(await fixture.publish(accepted), {
    kind: 'published',
    commit: accepted.landing,
  });
});

test('a prepared bare transaction refuses a symbolic contributor at the same reviewed object', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'bare');
  const intent = fixture.intent('direct contributor identity');
  fixture.install('same-object', intent.reviewedSource);
  fixture.alias('contributor', 'same-object');
  const result = await fixture.publish({
    ...intent,
    contributor: { remote: intent.remote, branch: 'contributor' },
  });
  assert.equal(result.kind, 'refused');
  assert.equal(fixture.head('staging'), intent.expectedTarget);
  assert.equal(fixture.head('contributor'), intent.reviewedSource);
  assert.equal(fixture.head('same-object'), intent.reviewedSource);
});

test('a push-only binding refuses an imported source guard before moving staging', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'push');
  const intent = fixture.intent('no source guard');
  fixture.install('contributor', intent.reviewedSource);
  const result = await fixture.publish({
    ...intent,
    contributor: { remote: intent.remote, branch: 'contributor' },
  });
  assert.equal(result.kind, 'refused');
  assert.equal(fixture.head('staging'), intent.expectedTarget);
});

test('wrong targets and mismatched landing trees or parents never reach the Git effect', async (t) => {
  const fixture = await GitPublicationFixture.create(t, 'push');
  const intent = fixture.intent('reviewed');
  const different = fixture.intent('different', intent.reviewedSource);
  for (const invalid of [
    { ...intent, target: 'main' },
    { ...intent, remote: 'https://example.invalid/foreign.git' },
    { ...intent, landing: different.landing },
    { ...intent, expectedTarget: different.reviewedSource },
  ]) {
    assert.equal((await fixture.publish(invalid)).kind, 'refused');
  }
  assert.equal(fixture.head('staging'), intent.expectedTarget);
});

/** Use independent Git object and ref stores to exercise the same public Cordis service as the Host. */
class GitPublicationFixture {
  private readonly directory: string;
  private readonly bare: string;
  private readonly remote: string;
  private readonly base: string;
  private readonly context = new Context();

  /** Make two repositories and seed the bare destination with the reviewed base. */
  constructor(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'arc-git-publication-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    this.directory = join(root, 'work');
    this.bare = join(root, 'remote.git');
    git(root, ['init', '--quiet', this.directory]);
    git(root, ['init', '--bare', '--quiet', this.bare]);
    this.remote = pathToFileURL(this.bare).href;
    git(this.directory, ['remote', 'add', 'origin', this.remote]);
    this.base = this.commit(this.tree('baseline'));
    this.install('staging', this.base);
    this.install('main', this.base);
  }

  /** Mount an explicitly chosen repository transport without tracking or review plugins. */
  static async create(t: TestContext, kind: 'push' | 'bare') {
    const fixture = new GitPublicationFixture(t);
    const policy = { remote: fixture.remote, staging: 'staging', protectedBranch: 'main' };
    await fixture.context.use(
      gitRepositoryPlugin(
        kind === 'bare'
          ? { ...policy, kind, directory: fixture.bare }
          : { ...policy, kind, directBranches: true },
      ),
    );
    return fixture;
  }

  /** Create distinct source and landing commits over the same reviewed tree. */
  intent(content: string, sourceParent = this.base): GitPublication {
    const tree = this.tree(content);
    return {
      remote: this.remote,
      target: 'staging',
      expectedTarget: this.base,
      reviewedSource: this.commit(tree, sourceParent),
      tree,
      landing: this.commit(tree, this.base, 'Published candidate'),
    };
  }

  /** Read the authoritative remote ref directly for independent verification. */
  head(branch: string) {
    return git(this.bare, ['rev-parse', 'refs/heads/' + branch]);
  }

  /** Simulate a contributor advancing a writable branch outside ArcNexus. */
  install(branch: string, commit: string) {
    git(this.directory, ['push', '--quiet', this.remote, commit + ':refs/heads/' + branch]);
  }

  /** Model a repository that aliases the staging name to a protected branch. */
  alias(branch: string, target: string) {
    git(this.bare, ['symbolic-ref', 'refs/heads/' + branch, 'refs/heads/' + target]);
  }

  /** Prepare the landing independently of the fixture's handcrafted commit. */
  prepare({ remote, target, expectedTarget, reviewedSource, tree }: GitPublication) {
    return this.context.gitRepository.prepare(
      this.directory,
      { remote, target, expectedTarget, reviewedSource, tree },
      new AbortController().signal,
    );
  }

  /** Ask the bound server for proof of the retained landing. */
  observes(intent: GitPublication, worktree = this.directory) {
    return this.context.gitRepository.observesLanding(
      worktree,
      intent,
      new AbortController().signal,
    );
  }

  /** Restart with the canonical origin and no local Git objects. */
  emptyWorkspace() {
    const reopened = join(this.directory, '..', 'reopened');
    git(this.directory, ['init', '--quiet', reopened]);
    git(reopened, ['remote', 'add', 'origin', this.remote]);
    return reopened;
  }

  /** Dispatch from a separate trusted publisher repository. */
  publishRetained(intent: GitPublication) {
    return this.context.gitStagingRepository.publishRetained(intent, new AbortController().signal);
  }

  /** Bind the work-ref service independently of the publisher. */
  workRefs(remote: string) {
    return bareWorkRefs(remote, 'staging', 'main', new AbortController().signal);
  }

  /** Supply only the original checked workspace to the work-ref adapter. */
  checkpoint(repository: ReturnType<typeof bareWorkRefs>, branch: string, head: string) {
    return repository.push(this.directory, branch, head);
  }

  /** Execute a scoped operation through the resolved Cordis service. */
  publish(intent: GitPublication) {
    return this.context.gitRepository.publish(this.directory, intent, new AbortController().signal);
  }

  /** Create a synthetic Git tree without writing source files. */
  private tree(content: string) {
    const blob = git(this.directory, ['hash-object', '-w', '--stdin'], content);
    return git(this.directory, ['mktree'], '100644 blob ' + blob + '\tfixture\n');
  }

  /** Create one synthetic commit with a specific parent and message. */
  private commit(tree: string, parent?: string, message = 'Fixture source') {
    return git(this.directory, ['commit-tree', tree, ...(parent ? ['-p', parent] : [])], message);
  }
}

function git(cwd: string, args: string[], input?: string) {
  return execFileSync('/usr/bin/git', args, {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      PATH: '/usr/bin:/bin',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
  }).trim();
}
