import type { RenderedRecord } from './records.js';
import { execFile } from 'node:child_process';
import {
  checksSatisfyPolicy,
  reviewOnlyChecks,
  stagingChecks,
  waitForGitHubCI,
  type StagingCIPolicy,
} from './staging-ci.js';
import { promisify } from 'node:util';
import { githubPages, title } from './github-transport.js';
import { decodeGitHubResponse, retryRead } from './read.js';
import { GitHubCheckFailure, type ProviderCheck } from './check-failure.js';
import { readGitHubChecks } from './github-checks.js';
import { GitHubTransport } from './git-transport.js';
import { isPublicationBinding, publicationAppIdentity } from './github-app-read.js';
import {
  assertContributorAdvance,
  observeContributor,
  type ContributorPush,
} from './contributor-pull.js';
import { managedRepository } from './managed-checkout.js';
import {
  confirmationChanged,
  failedSuiteDiagnostic,
  recordEarlierChecks,
  recordPolledChecks,
  requireRetainedSuites,
  type ProviderCISnapshot,
} from './github-ci-coverage.js';
import {
  GitHubPullReadFailure,
  GitHubReviewRejection,
  publishedPull,
  pullNumber,
  pullQueryArguments,
  pullReviewQuery,
  reviewDecision,
  type GitHubPullObservation,
  type GitHubVerificationObserver,
  type PublishedPull,
} from './github-pull.js';

export { isTransientReadFailure } from './read.js';
export { verifyBoundCommit } from './repository-read.js';
export { GitHubCheckFailure } from './check-failure.js';
export { combineStagingRequirements, type StagingCIPolicy } from './staging-ci.js';
export { GitHubIssueCreationFailure, legacyIssueTitleRejection } from './issue-failure.js';
export type { ContributorPull, ContributorPush } from './contributor-pull.js';
export {
  GitHubPullReadFailure,
  GitHubReviewRejection,
  type GitHubPullObservation,
  type PublishedPull,
} from './github-pull.js';

import {
  documentVerifiedReview,
  documentWorkComment,
  documentWorkIssue,
  githubReviewDocumentation,
  type ReviewClosureJournal,
  type VerifiedReview,
} from './github-delivery-record.js';
export type { ReviewClosureState } from './github-delivery-record.js';

const run = promisify(execFile);
export type GitHubCredential = (remote: string) => Promise<string>;

interface VerificationTarget {
  base: string;
  state: string;
  branch?: string;
  policy?: StagingCIPolicy;
}

/** Use the trusted GitHub CLI for scoped tracking and publication operations. */
export class GitHub {
  readonly repository: string;

  /** Verify the canonical GitHub target before invoking the provider. */
  constructor(
    remote: string,
    private readonly signal: AbortSignal,
    private readonly credential?: GitHubCredential,
  ) {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\.git$/.exec(remote);
    if (!match?.[1]) throw new Error('A canonical GitHub repository is required');
    this.repository = match[1];
  }

  /** Observe applicable CI policy and verify required checks at the exact merged identity. */
  get stagingChecks() {
    return stagingChecks(
      this.repository,
      this.signal,
      (path) => this.query(['api', path]),
      (evidence, prior) => this.checks(evidence, 'checks', prior),
      this.failedCheck.bind(this),
    );
  }

  /** Create the issue that identifies this admitted task. */
  async issue(goal: string, taskID: string, goalID: string, subject = goal) {
    return documentWorkIssue(goal, taskID, goalID, subject, this.signal, this.command.bind(this));
  }

  /** Correlate an uncertain issue creation through the exact hosted task marker. */
  async findIssue(taskID: string, goalID: string): Promise<string | undefined> {
    if (![taskID, goalID].every((id) => /^[a-f0-9]{64}$/.test(id)))
      throw new Error('Invalid goal or task identity');
    const search = encodeURIComponent(`repo:${this.repository} ${goalID} in:body`);
    const issues = await this.pages(
      `search/issues?q=${search}`,
      '.items[]|{number,body}',
      (items) => items as { number: number; body: string }[],
    );
    const actual = issues.filter(({ body }) => body.endsWith(`<!-- arcnexus-task:${taskID} -->`));
    if (actual.length > 1) throw new Error(`Ambiguous GitHub issues for task ${taskID}`);
    return actual[0] && String(actual[0].number);
  }

  /** Confirm the exact recorded issue is still present in the captured repository. */
  async verifyIssue(issue: string) {
    if (!/^\d+$/.test(issue)) throw new Error('Invalid recorded GitHub issue');
    const observed = JSON.parse(
      await this.query(['api', `repos/${this.repository}/issues/${issue}`]),
    );
    if (String(observed.number) !== issue || observed.pull_request)
      throw new Error(`GitHub issue #${issue} could not be verified`);
  }

  /** Reconcile a progress comment through its exact durable identity. */
  async workComment(issue: string, record: RenderedRecord, original?: RenderedRecord<'review'>) {
    const id = issue.startsWith('https:') ? String(pullNumber(issue, this.repository)) : issue;
    return documentWorkComment(
      this.repository,
      id,
      record,
      this.pages.bind(this),
      this.command.bind(this),
      this.workCommentAuthor.bind(this),
      original,
    );
  }

  /** Bind comment recovery to the configured App or the authenticated GitHub CLI actor. */
  private async workCommentAuthor() {
    if (isPublicationBinding(this.credential)) {
      await this.environment();
      const { id, actor } = publicationAppIdentity(this.credential);
      return { actor, app: id };
    }
    const actor = await this.query(['api', 'user', '--jq', '.login']);
    if (!/^[\w-]+$/.test(actor)) throw new Error('GitHub work comment requires a verified author');
    return { actor };
  }

  /** Create one staging PR after the checked candidate has been pushed. */
  async pull(base: string, head: string, titleText: string, body: string) {
    return this.command([
      'pr',
      'create',
      '--base',
      base,
      '--head',
      head,
      '--title',
      title(titleText),
      '--body',
      body,
    ]);
  }

  /** Find the retained issue branch's PR, including a PR whose merge reply was lost. */
  async publication(branch: string): Promise<PublishedPull | undefined> {
    const owner = this.repository.split('/')[0];
    const head = encodeURIComponent(`${owner}:${branch}`);
    return this.pages(`repos/${this.repository}/pulls?head=${head}&state=all`, '.[]', (matches) => {
      if (matches.length > 1) throw new Error(`Ambiguous GitHub publication for ${branch}`);
      if (matches.length === 0) return undefined;
      return publishedPull(matches[0], this.repository, { branch });
    });
  }

  /** Observe the exact remote ref. An absent ref and an unavailable query are distinct. */
  async remoteHead(branch: string): Promise<string | undefined> {
    return this.gitTransport().remoteHead(branch);
  }

  /** Inspect the admitted contributor's exact head, branch, destination, and linked issue. */
  contributorPullRequest(number: string, target: string) {
    const pr = `https://github.com/${this.repository}/pull/${number}`;
    return observeContributor(
      this.query.bind(this),
      this.repository,
      pr,
      target,
      isPublicationBinding(this.credential),
    );
  }

  /** Fetch an already observed immutable commit without changing the checkout or branch. */
  async retainRevision(directory: string, revision: string) {
    this.signal.throwIfAborted();
    const remote = `https://github.com/${this.repository}.git`;
    const token = (await this.environment()).GH_TOKEN;
    await managedRepository({ directory, remote, token, revision });
    this.signal.throwIfAborted();
  }

  /** Push only the verified task commit to its captured issue branch. */
  async push(worktree: string, branch: string, head: string, previous = '') {
    if (
      !/^\d+-[\w-]+$/.test(branch) ||
      !/^[a-f0-9]{40}$/.test(head) ||
      (previous && !/^[a-f0-9]{40}$/.test(previous))
    )
      throw new Error('Invalid verified publication identity');
    await this.gitTransport().push(worktree, branch, head, previous);
  }

  /** Update an admitted contributor ref only when it retains the exact observed head. */
  async pushContributor(worktree: string, input: ContributorPush) {
    const number = pullNumber(input.pr, this.repository);
    const observed = await this.contributorPullRequest(String(number), input.target);
    assertContributorAdvance(input, observed);
    const git = this.gitTransport();
    await git.assertFastForward(worktree, input.previous, input.head);
    await git.push(worktree, input.branch, input.head, input.previous);
  }

  /** Reuse the same trusted Git transport for ordinary and contributor publication. */
  private gitTransport() {
    return new GitHubTransport(
      `https://github.com/${this.repository}.git`,
      this.signal,
      this.environment.bind(this),
    );
  }

  /** Verify the pinned candidate and report the complete observation before delivery proceeds. */
  async verify(
    pr: string,
    head: string,
    base: string,
    state = 'OPEN',
    branch?: string,
    observe?: GitHubVerificationObserver,
    beforeWait?: () => Promise<void>,
    policy?: StagingCIPolicy,
  ) {
    const pinned = { repository: this.repository, pr, head };
    const target = { base, state, branch, policy };
    let earlierChecks: GitHubPullObservation['earlierChecks'];
    let previous: ProviderCISnapshot | undefined;
    for (;;) {
      const evidence: GitHubPullObservation = { ...pinned, earlierChecks };
      const attempt = await this.verificationAttempt(evidence, target, previous, observe);
      if (attempt.ready) return observe?.(evidence, 'verified');
      previous = attempt.snapshot;
      if (recordPolledChecks(evidence)) observe?.(evidence, 'pending');
      earlierChecks = evidence.earlierChecks;
      await beforeWait?.();
      await waitForGitHubCI(this.signal);
    }
  }

  /** Decide from fresh provider facts and retain partial facts when an in-flight read is cancelled. */
  private async verificationAttempt(
    evidence: GitHubPullObservation,
    target: VerificationTarget,
    previous: ProviderCISnapshot | undefined,
    observe?: GitHubVerificationObserver,
  ) {
    try {
      const facts = await this.verificationFacts(evidence, target, previous);
      const { failed, review, suites } = facts;
      if (review === 'CHANGES_REQUESTED') throw new GitHubReviewRejection(evidence);
      if (failed) throw await this.failedCheck(failed, evidence);
      if (facts.confirmationChanged)
        throw new GitHubPullReadFailure(
          'CI confirmation',
          evidence,
          new Error('GitHub CI changed during review'),
        );
      return {
        ready: facts.reviewCurrent,
        snapshot: { checks: facts.observedChecks, suites },
      };
    } catch (error) {
      if (this.signal.aborted && evidence.pull) observe?.(evidence, 'pending');
      throw error;
    }
  }

  /** Join head-pinned facts while retaining completed reads for an unavailable provider response. */
  private async verificationFacts(
    evidence: GitHubPullObservation,
    target: VerificationTarget,
    previous?: ProviderCISnapshot,
  ) {
    const current = await this.verificationPull(evidence, target, 'pull');
    const initial =
      target.policy?.length === 0
        ? reviewOnlyChecks()
        : await this.checks(evidence, 'checks', previous);
    const review = await this.pullRead('review decision', evidence, () => this.review(current));
    evidence.reviewDecision = review;
    if (
      review === 'CHANGES_REQUESTED' ||
      review === 'REVIEW_REQUIRED' ||
      !checksSatisfyPolicy(initial, target.policy)
    )
      return { ...initial, review, reviewCurrent: false, confirmationChanged: false };

    const confirmed = await this.confirmCI(evidence, target, initial);
    return { ...confirmed, review };
  }

  /** Confirm the same CI scope after review or require fresh review after observed CI progress. */
  private async confirmCI(
    evidence: GitHubPullObservation,
    target: VerificationTarget,
    initial: Awaited<ReturnType<typeof readGitHubChecks>>,
  ) {
    const confirmed =
      target.policy?.length === 0
        ? initial
        : await this.checks(evidence, 'confirmedChecks', {
            checks: initial.observedChecks,
            suites: initial.suites,
          });
    const ready = checksSatisfyPolicy(confirmed, target.policy);
    // Preserve terminal failures observed after review, even when the provider reread is green.
    const failed = confirmed.failed ?? confirmed.progress.failure;
    const changed = !failed && confirmationChanged(initial, confirmed, ready);
    const reviewCurrent = ready && !failed && !changed && confirmed.progress.suites.size === 0;
    if (reviewCurrent) await this.verificationPull(evidence, target, 'confirmedPull');
    return { ...confirmed, failed, reviewCurrent, confirmationChanged: changed };
  }

  /** Retain the observed PR even when it conflicts with captured publication identity. */
  private verificationPull(
    evidence: GitHubPullObservation,
    { base, state, branch }: VerificationTarget,
    slot: 'pull' | 'confirmedPull',
  ) {
    const read = slot === 'pull' ? 'PR identity' : 'PR confirmation';
    return this.pullRead(read, evidence, async () => {
      const current = await this.boundPublication(evidence.pr, branch);
      evidence[slot] = current;
      if (
        current.head !== evidence.head ||
        current.target !== base ||
        current.state !== state.toLowerCase()
      )
        throw new Error(`GitHub PR changed before integration: ${evidence.pr}`);
      return current;
    });
  }

  /** Keep both CI snapshots and their partial results when verification cannot proceed. */
  private checks(
    evidence: GitHubPullObservation,
    slot: 'checks' | 'confirmedChecks',
    prior?: ProviderCISnapshot,
  ) {
    const read = slot === 'checks' ? 'CI checks' : 'CI confirmation';
    const suites = slot === 'checks' ? 'suites' : 'confirmedSuites';
    const observedChecks = slot === 'checks' ? 'observedChecks' : 'confirmedObservedChecks';
    return this.pullRead(read, evidence, () =>
      readGitHubChecks(
        (args) => this.query(args),
        this.repository,
        evidence.head,
        {
          checks: (observed) => {
            evidence[slot] = observed;
          },
          observedChecks: (observed) => {
            evidence[observedChecks] = observed;
          },
          suites: (observed, phase) => {
            evidence[suites] = observed;
            if (phase === 'initial') requireRetainedSuites(observed, prior);
          },
          earlier: (checks, suites) => recordEarlierChecks(evidence, read, { checks, suites }),
        },
        prior,
      ),
    );
  }

  /** Preserve complete check diagnostics from the authorized repository's provider job. */
  private async failedCheck(check: ProviderCheck, evidence: GitHubPullObservation) {
    const job = /\/job\/(\d+)/.exec(check.detailsUrl ?? '')?.[1];
    const suite = failedSuiteDiagnostic(evidence, check);
    const log = job
      ? await this.pullRead('CI job log', evidence, () =>
          this.query(['api', `repos/${this.repository}/actions/jobs/${job}/logs`], true),
        )
      : JSON.stringify(suite ?? check, null, 2);
    return new GitHubCheckFailure(evidence.pr, evidence.head, check, log, evidence);
  }

  /** Record the verified Git landing without asking GitHub to merge the review. */
  documentPublication(input: VerifiedReview, closure: ReviewClosureJournal) {
    const number = pullNumber(input.url, this.repository);
    const transport = githubReviewDocumentation(this.repository, number, {
      observe: () => this.boundPublication(input.url),
      pages: this.pages.bind(this),
      command: this.command.bind(this),
      app: () => publicationAppIdentity(this.credential),
    });
    return documentVerifiedReview(this.repository, input, transport, closure);
  }

  /** Recognize the canonical PR and retrieve only its publication identity. */
  async boundPublication(pr: string, branch?: string) {
    const number = pullNumber(pr, this.repository);
    const value = await this.query(['api', `repos/${this.repository}/pulls/${number}`]);
    return decodeGitHubResponse(value, `PR ${number}`, () =>
      publishedPull(JSON.parse(value), this.repository, { branch, number }),
    );
  }

  /** Read the authoritative aggregate review decision without expanding CI contexts. */
  private async review(pr: PublishedPull) {
    const number = pullNumber(pr.url, this.repository);
    const value = await this.query(pullQueryArguments(pullReviewQuery, this.repository, number));
    return decodeGitHubResponse(value, `PR ${number} review`, () =>
      reviewDecision(JSON.parse(value), pr),
    );
  }

  /** Attach the completed observations to a failed read for Delivery to retain. */
  private async pullRead<T>(
    read: string,
    evidence: GitHubPullObservation,
    operation: () => Promise<T>,
  ) {
    try {
      return await operation();
    } catch (cause) {
      if (this.signal.aborted) throw cause;
      throw new GitHubPullReadFailure(read, evidence, cause);
    }
  }

  /** Retry transient failures only at explicit read-only provider call sites. */
  private query(args: string[], complete = false) {
    return retryRead(() => this.command(args, complete), this.signal);
  }

  /** Read all provider pages without truncating their decoded values. */
  private pages<T>(endpoint: string, selection: string, decode: (items: unknown[]) => T) {
    return githubPages(this.query.bind(this), endpoint, selection, decode);
  }

  /** Run a scoped provider action without interpolating model content into a shell. */
  private async command(args: string[], complete = false) {
    const scoped = args[0] === 'api' ? args : [...args, '--repo', this.repository];
    const { stdout } = await run('/usr/bin/gh', scoped, {
      signal: this.signal,
      maxBuffer: Infinity,
      env: { ...(await this.environment()), GH_PROMPT_DISABLED: '1' },
    });
    return complete ? stdout : stdout.trim();
  }

  /** Give the scoped token only to the trusted GitHub or Git subprocess. */
  private async environment() {
    if (!this.credential) return process.env;
    const token = await this.credential('https://github.com/' + this.repository + '.git');
    return { ...process.env, GH_TOKEN: token };
  }
}

export { boundBranchHead, managedRepository, type CheckoutGit } from './managed-checkout.js';

export {
  githubAppReadToken,
  githubAppPublication,
  githubAppContentsWriteToken,
  githubAppNativeMergeCredential,
} from './github-app-read.js';
export {
  gitRepositoryPlugin,
  type GitRepositoryBinding,
  type GitRepositoryService,
} from './git-repository.js';
export * from './git-publication.js';
export * from './repository-merge.js';
export * from './journal-records.js';
export { githubGitEnvironment } from './git-transport.js';
export * from './provider-services.js';
export * from './repository-identity.js';
export * from './work-refs.js';
export * from './records.js';
