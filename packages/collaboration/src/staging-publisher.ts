import { z } from 'zod';
import { githubReadHeaders, githubRepository } from './repository-read.js';
import { verifyStagingRules, type StagingRules } from './staging-rules.js';
import type { GuardedMergeResult, ProtectedStagingRequest } from './staging-publisher-contract.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const binding = z.object({ ref: z.string(), sha, repo: z.object({ full_name: z.string() }) });
const pullResponse = z.object({
  state: z.literal('open'),
  draft: z.literal(false),
  html_url: z.url(),
  head: binding,
  base: binding,
});
const refResponse = z.object({
  ref: z.string(),
  object: z.object({ type: z.literal('commit'), sha }),
});
const commitResponse = z.object({ sha, tree: z.object({ sha }) });
const compareResponse = z.object({
  status: z.literal('ahead'),
  merge_base_commit: z.object({ sha }),
});
const mergeResponse = z.object({ merged: z.literal(true), sha });

type Claim = (input: ProtectedStagingRequest) => Promise<boolean>;

export type ProtectedPublisherBinding = Omit<StagingRules, 'repository'> & {
  remote: string;
  rulesToken(): Promise<string>;
  mergeToken(): Promise<string>;
};

/** Publish only a verified staging intent through the exclusive server-side GitHub actor. */
export class StagingPublisher {
  private readonly repository: string;

  /** Bind the credentials and rules independently of any worker request. */
  constructor(
    private readonly policy: ProtectedPublisherBinding,
    private readonly claim: Claim,
    private readonly request = fetch,
  ) {
    const remote = githubRepository(policy.remote);
    if (!remote || policy.target !== 'staging')
      throw new Error('Invalid protected staging binding');
    this.repository = remote[1] + '/' + remote[2];
  }

  /** Claim a fenced journal effect, prove live policy, then send exactly one pinned merge. */
  async publish(input: ProtectedStagingRequest, signal: AbortSignal): Promise<GuardedMergeResult> {
    const pull = this.pullPath(input);
    if (!pull)
      return { kind: 'refused', reason: 'The PR is outside the protected staging publisher' };
    signal.throwIfAborted();
    if (!(await this.claim(input)))
      throw new Error('The staging dispatch is absent or already claimed');
    let read;
    try {
      await this.verifyPolicy(signal);
      signal.throwIfAborted();
      read = this.gitHub(await this.policy.mergeToken(), signal);
      const observed = await this.preflight(input, pull, read, signal);
      if (observed) return observed;
    } catch (error) {
      signal.throwIfAborted();
      return {
        kind: 'refused',
        reason: error instanceof Error ? error.message : 'Protected staging proof unavailable',
      };
    }
    return this.merge(read, pull, input.head);
  }

  /** Refuse URL aliases and all destinations outside the configured repository and staging ref. */
  private pullPath(input: ProtectedStagingRequest) {
    if (input.remote !== this.policy.remote || input.target !== this.policy.target) return;
    const base = 'https://github.com/' + this.repository + '/pull/';
    const number = input.pr.startsWith(base) && input.pr.slice(base.length);
    if (number && /^\d+$/.test(number)) return `repos/${this.repository}/pulls/${number}`;
  }

  /** Obtain the separately scoped GitHub token and use it only for policy reads. */
  private async verifyPolicy(signal: AbortSignal) {
    const ruleRead = this.gitHub(await this.policy.rulesToken(), signal);
    await verifyStagingRules((path) => json(ruleRead(path)), {
      ...this.policy,
      repository: this.repository,
    });
  }

  /** Observe both identities before an irreversible request can leave this service. */
  private async preflight(
    input: ProtectedStagingRequest,
    path: string,
    read: ReturnType<StagingPublisher['gitHub']>,
    signal: AbortSignal,
  ): Promise<GuardedMergeResult | undefined> {
    const ref = 'refs/heads/' + input.target;
    const observed = refResponse.parse(
      await json(
        read(`repos/${this.repository}/git/ref/heads/${encodeURIComponent(input.target)}`),
      ),
    );
    if (observed.ref !== ref) throw new Error('GitHub returned a different staging ref');
    if (observed.object.sha !== input.parent)
      return { kind: 'stale', observedBase: observed.object.sha };
    const pull = pullResponse.parse(await json(read(path)));
    if (!this.exactPull(input, pull))
      throw new Error('The verified GitHub PR head or target changed');
    await this.verifyTree(input, read);
    signal.throwIfAborted();
  }

  /** Require the verified tree to be ahead of staging before allowing a squash. */
  private async verifyTree(
    input: ProtectedStagingRequest,
    read: ReturnType<StagingPublisher['gitHub']>,
  ) {
    const comparison = compareResponse.parse(
      await json(read(`repos/${this.repository}/compare/${input.parent}...${input.head}`)),
    );
    if (comparison.merge_base_commit.sha !== input.parent)
      throw new Error('The independently reviewed tree is not based on the exact staging parent');
    const commit = commitResponse.parse(
      await json(read(`repos/${this.repository}/git/commits/${input.head}`)),
    );
    if (commit.sha !== input.head || commit.tree.sha !== input.candidate)
      throw new Error('The PR head does not contain the independently reviewed tree');
  }

  /** Compare PR head, branch and exact staging destination from fresh provider facts. */
  private exactPull(input: ProtectedStagingRequest, pull: z.output<typeof pullResponse>) {
    const { base, head } = pull;
    return (
      pull.html_url === input.pr &&
      base.ref === input.target &&
      base.sha === input.parent &&
      head.ref === input.branch &&
      head.sha === input.head &&
      [base.repo, head.repo].every(
        ({ full_name }) => full_name.toLowerCase() === this.repository.toLowerCase(),
      )
    );
  }

  /** Never retry a merge command. Only documented definitive refusals may clear the fence. */
  private async merge(
    read: ReturnType<StagingPublisher['gitHub']>,
    path: string,
    head: string,
  ): Promise<GuardedMergeResult> {
    const response = await read(path + '/merge', {
      method: 'PUT',
      body: JSON.stringify({ merge_method: 'squash', sha: head }),
    });
    if ([403, 405, 409].includes(response.status))
      return {
        kind: 'refused',
        reason: `GitHub refused the exact protected staging merge (${response.status})`,
      };
    const result = mergeResponse.parse(await json(Promise.resolve(response)));
    return { kind: 'merged', commit: result.sha };
  }

  /** Send credentials only to the pinned GitHub API host and never follow a redirect. */
  private gitHub(token: string, signal: AbortSignal) {
    return (path: string, init: RequestInit = {}) =>
      this.request('https://api.github.com/' + path, {
        ...init,
        signal,
        redirect: 'error',
        headers: { ...githubReadHeaders(token), 'content-type': 'application/json' },
      });
  }
}

async function json(response: Promise<Response>) {
  const value = await response;
  if (!value.ok)
    throw new Error(`GitHub protected staging observation unavailable (${value.status})`);
  return value.json();
}

export {
  guardedMergeResult,
  protectedStagingRequest,
  type ProtectedStagingPublisher,
  type ProtectedStagingRequest,
  type GuardedMergeResult,
} from './staging-publisher-contract.js';
