import { z } from 'zod';
import {
  gitObjectId,
  type NativeGitHubMergeIntent,
  type GitPublicationResult,
} from './git-publication.js';
import { githubReadHeaders, githubRepository } from './repository-read.js';
import { pullNumber } from './github-pull.js';
import {
  githubMergePolicyIdentity,
  verifyGitHubMergePolicy,
  type GitHubMergePolicy,
  type GitHubRead,
} from './github-merge-policy.js';

const pullRef = z.object({
  ref: z.string(),
  sha: gitObjectId,
  repo: z.object({ id: z.int() }).nullable(),
});
const pull = z.object({
  number: z.int(),
  state: z.string(),
  draft: z.boolean().optional(),
  merged: z.boolean(),
  merge_commit_sha: gitObjectId.nullable(),
  user: z.object({ login: z.string(), type: z.string() }),
  merged_by: z.object({ login: z.string(), type: z.string() }).nullable().optional(),
  head: pullRef,
  base: pullRef,
});
const ref = z.object({ object: z.object({ sha: gitObjectId }) });
const merge = z.object({ merged: z.literal(true), sha: gitObjectId });
const candidateTree = z.object({ tree: z.object({ sha: gitObjectId }) });
const comparison = z.object({ merge_base_commit: z.object({ sha: gitObjectId }) });

interface GitHubMergeTarget {
  remote: string;
  target: string;
  publisherApp: number;
  policy: GitHubMergePolicy;
}

type Credential = () => Promise<{ token: string; actor: string }>;

/** Write one exact native PR from the trusted gateway's repository-bound identity. */
export class GitHubMergePublisher {
  readonly profile;
  private readonly repository;

  /** Pin the only repository, target and confirmed ruleset snapshot eligible to publish. */
  constructor(
    private readonly binding: GitHubMergeTarget,
    private readonly credential: Credential,
    private readonly request: typeof fetch = fetch,
  ) {
    const repository = githubRepository(binding.remote);
    if (!repository) throw new Error('The native publisher requires a GitHub repository');
    this.repository = repository.slice(1).join('/');
    this.profile = {
      adapter: 'github-pr' as const,
      policy: githubMergePolicyIdentity(binding.policy, binding.publisherApp),
    };
  }

  /** Check the observed base under the enforced writer rules before using the head-pinned API. */
  async dispatch(
    intent: NativeGitHubMergeIntent,
    signal: AbortSignal,
  ): Promise<GitPublicationResult> {
    const number = this.number(intent);
    if (!number)
      return refused('The native merge is outside the trusted repository, ref or policy');
    const ready = await this.prepare(intent, number, signal).catch((cause: unknown) => {
      signal.throwIfAborted();
      return refused('Cannot verify the native merge prerequisites: ' + String(cause));
    });
    if ('kind' in ready) return ready;
    return this.merge(number, intent, ready.token, signal);
  }

  /** Check all immutable inputs and the live base before issuing the only write. */
  private async prepare(intent: NativeGitHubMergeIntent, number: number, signal: AbortSignal) {
    const [read, access] = await this.open();
    const { policy, publisherApp, target } = this.binding;
    if (!(await verifyGitHubMergePolicy(read, policy, target, publisherApp, signal)))
      return refused('The native GitHub writer and verification policy could not be established');
    const current = pull.parse(await read('pulls/' + number, signal));
    if (
      !this.samePull(current, intent, number) ||
      current.draft ||
      current.state !== 'open' ||
      current.merged
    )
      return refused(
        'The open ArcNexus pull request does not match the retained source and target',
      );
    if (current.head.sha !== intent.reviewedSource)
      return { kind: 'stale' as const, branch: intent.sourceBranch, observed: current.head.sha };
    const path = 'git/ref/heads/' + target.split('/').map(encodeURIComponent).join('/');
    const observed = ref.parse(await read(path, signal)).object.sha;
    if (observed !== intent.expectedTarget)
      return { kind: 'stale' as const, branch: target, observed };
    if (!(await matchesCandidate(read, intent, signal)))
      return refused('The GitHub source tree or merge base differs from the independent review');
    return access;
  }

  /** Pin the source SHA and retain GitHub's request identity when the transport supplies it. */
  private async merge(
    number: number,
    intent: NativeGitHubMergeIntent,
    token: string,
    signal: AbortSignal,
  ) {
    const [title, ...message] = intent.message.split('\n');
    const response = await this.call('pulls/' + number + '/merge', token, signal, {
      merge_method: 'squash',
      sha: intent.reviewedSource,
      commit_title: title,
      commit_message: message.join('\n').trim(),
    });
    const providerRequest = response.headers.get('x-github-request-id') ?? undefined;
    if (response.status === 409)
      return { kind: 'stale' as const, branch: intent.sourceBranch, providerRequest };
    if ([403, 404, 405, 422].includes(response.status))
      return {
        ...refused('GitHub refused the direct PR merge (HTTP ' + response.status + ')'),
        providerRequest,
      };
    const result = merge.safeParse(
      response.ok ? await response.json().catch(() => undefined) : undefined,
    );
    if (!result.success)
      return { ...uncertain('GitHub did not acknowledge the direct PR merge'), providerRequest };
    return { kind: 'published' as const, commit: result.data.sha, providerRequest };
  }

  /** A pending request is confirmed only by the retained PR and verified publisher actor. */
  async observe(
    intent: NativeGitHubMergeIntent,
    signal: AbortSignal,
  ): Promise<GitPublicationResult> {
    const number = this.number(intent);
    if (!number) return uncertain('The retained native merge binding is unavailable');
    const [read, access] = await this.open();
    const current = pull.parse(await read('pulls/' + number, signal));
    if (
      !this.samePull(current, intent, number) ||
      current.head.sha !== intent.reviewedSource ||
      !current.merged ||
      !current.merge_commit_sha ||
      current.merged_by?.type !== 'Bot' ||
      current.merged_by.login !== access.actor
    )
      return uncertain('The retained GitHub PR does not yet prove an attributable merge');
    return { kind: 'published', commit: current.merge_commit_sha };
  }

  /** Keep the authenticated author and exact repositories and refs bound to the review. */
  private samePull(
    current: z.output<typeof pull>,
    intent: NativeGitHubMergeIntent,
    number: number,
  ) {
    const { repositoryId, reviewActor } = this.binding.policy;
    return (
      current.number === number &&
      current.user.type === 'Bot' &&
      current.user.login === reviewActor &&
      current.head.repo?.id === repositoryId &&
      current.base.repo?.id === repositoryId &&
      current.head.ref === intent.sourceBranch &&
      current.base.ref === intent.target
    );
  }

  /** Reject any URL or intent outside the trusted publisher binding. */
  private number(intent: NativeGitHubMergeIntent) {
    if (
      intent.remote !== this.binding.remote ||
      intent.target !== this.binding.target ||
      intent.policy !== this.profile.policy
    )
      return;
    try {
      return pullNumber(intent.review, this.repository);
    } catch {
      return;
    }
  }

  /** Mint a repository-scoped credential and bind its read transport. */
  private async open() {
    const access = await this.credential();
    const read = async (path: string, signal: AbortSignal) => {
      const response = await this.call(path, access.token, signal);
      if (!response.ok)
        throw new Error('GitHub merge observation unavailable (HTTP ' + response.status + ')');
      return response.json() as Promise<unknown>;
    };
    return [read, access] as const;
  }

  /** Keep App authentication on the canonical GitHub API origin. */
  private call(path: string, token: string, signal: AbortSignal, body?: object) {
    return this.request('https://api.github.com/repos/' + this.repository + '/' + path, {
      method: body ? 'PUT' : 'GET',
      signal,
      redirect: 'error',
      headers: {
        ...githubReadHeaders(token),
        // The retained PR landing SHA is available in this published API version.
        'x-github-api-version': '2022-11-28',
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
}

/** Prove that the immutable approved source contains the expected base and tree. */
async function matchesCandidate(
  read: GitHubRead,
  intent: NativeGitHubMergeIntent,
  signal: AbortSignal,
) {
  const { reviewedSource, expectedTarget, tree } = intent;
  const [commit, basis] = await Promise.all([
    read('git/commits/' + reviewedSource, signal),
    read('compare/' + expectedTarget + '...' + reviewedSource, signal),
  ]);
  return (
    candidateTree.parse(commit).tree.sha === tree &&
    comparison.parse(basis).merge_base_commit.sha === expectedTarget
  );
}

const refused = (reason: string) => ({ kind: 'refused' as const, reason });
const uncertain = (reason: string) => ({ kind: 'uncertain' as const, reason });
