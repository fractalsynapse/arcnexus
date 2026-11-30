import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { GitHubTransport } from '../../src/git-transport.js';
import { githubAppPublication } from '../../src/index.js';
import { ProviderResults, head, pr } from '../fixtures/provider-results.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['regression'] } as const;

const repository = 'example/project';
const remote = `https://github.com/${repository}.git`;
const branch = 'contributor/refine-views';
const base = 'b'.repeat(40);
const tree = 'c'.repeat(40);
const issue = `https://github.com/${repository}/issues/17`;
const linkedIssue = {
  number: 17,
  url: issue,
  state: 'OPEN',
  repository: { nameWithOwner: repository },
};
const headRef = {
  name: branch,
  prefix: 'refs/heads/',
  target: { oid: head, tree: { oid: tree } },
  refUpdateRule: null,
};
const proposed = {
  url: pr,
  number: 99,
  state: 'OPEN',
  isDraft: false,
  baseRefName: 'staging',
  baseRefOid: base,
  baseRef: { target: { oid: base } },
  headRefName: branch,
  headRefOid: head,
  headRef,
  headRepository: { nameWithOwner: repository },
  closingIssuesReferences: { totalCount: 1, nodes: [linkedIssue] },
};

test('contributor admission observes the exact staged PR head, tree and authoritative linked issue', async (t) => {
  const { provider, calls } = new ProviderResults(t, (args) => {
    assert.deepEqual(args.slice(0, 2), ['api', 'graphql']);
    assert(
      args.some((arg) => arg.startsWith('query=query') && arg.includes('closingIssuesReferences')),
    );
    return response();
  });
  assert.deepEqual(await provider.contributorPullRequest('99', 'staging'), {
    pr,
    issue,
    sourceRepository: remote,
    branch,
    head,
    base,
    tree,
  });
  assert.equal(calls.length, 1);
});

test('contributor observation follows the current staging ref when GitHub retains an older PR base', async (t) => {
  const current = 'd'.repeat(40);
  const { provider } = new ProviderResults(t, () =>
    response({ baseRef: { target: { oid: current } } }),
  );
  const observed = await provider.contributorPullRequest('99', 'staging');
  assert.equal(observed.base, current);
  assert.equal(observed.head, head);
  assert.equal(observed.issue, issue);
});

const refused = [
  [response({ headRepository: { nameWithOwner: 'other/project' } }), /foreign fork/],
  [response({ isDraft: true }), /open non-draft/],
  [response({ baseRefName: 'main' }), /staging destination/],
  [response({ baseRef: { target: null } }), /staging destination/],
  [response({ headRef: null }), /unwritable/],
  [response({ headRef: { ...headRef, refUpdateRule: { viewerCanPush: false } } }), /unwritable/],
  [response(undefined, 'READ'), /unwritable/],
  [response(undefined, null), /unwritable/],
  [
    response({ closingIssuesReferences: { totalCount: 2, nodes: [linkedIssue] } }),
    /one linked open issue/,
  ],
  [
    response({
      closingIssuesReferences: { totalCount: 1, nodes: [{ ...linkedIssue, state: 'CLOSED' }] },
    }),
    /one linked open issue/,
  ],
  [
    response({
      closingIssuesReferences: {
        totalCount: 1,
        nodes: [{ ...linkedIssue, repository: { nameWithOwner: 'other/project' } }],
      },
    }),
    /one linked open issue/,
  ],
] as const;

for (const [observation, diagnostic] of refused)
  test(`contributor admission holds for ${diagnostic}`, async (t) => {
    const { provider } = new ProviderResults(t, () => observation);
    await assert.rejects(provider.contributorPullRequest('99', 'staging'), diagnostic);
  });

function response(pull?: unknown, viewerPermission: string | null = 'MAINTAIN') {
  return JSON.stringify({
    data: {
      repository: {
        nameWithOwner: repository,
        defaultBranchRef: { name: 'main' },
        isArchived: false,
        isDisabled: false,
        isLocked: false,
        viewerPermission,
        pullRequest: Object.assign({}, proposed, pull),
      },
    },
  });
}

test('an authorized GitHub App may observe the source when GitHub omits user permissions', async (t) => {
  const write = githubAppPublication(remote, { appId: '17', privateKey: 'isolated fixture' });
  const { provider } = new ProviderResults(t, () => response(undefined, null), remote, write);
  assert.equal((await provider.contributorPullRequest('99', 'staging')).branch, branch);
});

test('a contributor correction only dispatches the exact fast-forward branch update', async (t) => {
  const { git, worktree } = contributorWorktree(t);
  const original = commit(git, 'Original');
  const previous = commit(git, 'Retain contributor history');
  const updated = commit(git, 'Checked steward update');
  const { provider } = new ProviderResults(t, () =>
    response({
      headRefOid: previous,
      headRef: { ...headRef, target: { ...headRef.target, oid: previous } },
    }),
  );
  const upstream = t.mock.method(GitHubTransport.prototype, 'push', async () => {});
  const input = { pr, issue, branch, target: 'staging', head: updated, previous };
  await assert.rejects(
    provider.pushContributor(worktree, { ...input, previous: original }),
    /source head changed/,
  );
  await assert.rejects(
    provider.pushContributor(worktree, { ...input, head: original }),
    /preserve the exact observed branch history/,
  );
  assert.equal(upstream.mock.callCount(), 0);
  await provider.pushContributor(worktree, input);
  assert.deepEqual(
    upstream.mock.calls.map(({ arguments: args }) => args),
    [[worktree, branch, updated, previous]],
  );
});

function contributorWorktree(t: TestContext) {
  const worktree = mkdtempSync(join(tmpdir(), 'arc-contributor-push-'));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      '/usr/bin/git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.test',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: worktree },
    )
      .toString()
      .trim();
  git('init', '--quiet');
  return { git, worktree };
}

function commit(git: (...args: string[]) => string, subject: string) {
  git('commit', '--quiet', '--allow-empty', '-m', subject);
  return git('rev-parse', 'HEAD');
}
