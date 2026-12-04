import type { Context } from 'cordis';
import {
  type GitPublicationDraft,
  type GitPublication,
  type GitPublicationResult,
  type RepositoryMergeIntent,
  type RepositoryMergeBinding,
  type NativeGitHubMergeIntent,
  isNativeGitHubMerge,
} from './git-publication.js';
import type { GitRepositoryService } from './git-repository.js';

export type MergeDispatch = (
  intent: RepositoryMergeIntent,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

export interface MergeBasis {
  draft: GitPublicationDraft;
  review: string;
  sourceBranch?: string;
}

export interface RepositoryMergeAdapter {
  /** Capture the immutable intent before the caller opens the effect. */
  prepare(worktree: string, basis: MergeBasis, signal: AbortSignal): Promise<RepositoryMergeIntent>;
  /** Dispatch the exact retained intent through its installed authority. */
  dispatch(
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    publish?: MergeDispatch,
  ): Promise<GitPublicationResult>;
  /** Establish the outcome from independent observations without dispatch. */
  reconcile(
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    acknowledged?: GitPublicationResult,
  ): Promise<GitPublicationResult>;
}

const missing = (): GitPublicationResult => ({
  kind: 'uncertain',
  reason: 'The exact repository landing could not be confirmed',
});

/** Retain the prepared Git object and preserve the same conditional ref update. */
export class GuardedGitMerge implements RepositoryMergeAdapter {
  /** Reuse the repository's exact ref and object checks. */
  constructor(private readonly git: GitRepositoryService) {}

  /** Prepare the deterministic landing while retaining its reviewed basis. */
  async prepare(
    worktree: string,
    { draft }: MergeBasis,
    signal: AbortSignal,
  ): Promise<RepositoryMergeIntent> {
    return { ...draft, landing: await this.git.prepare(worktree, draft, signal) };
  }

  /** Use the existing guarded update or the caller's trusted transport. */
  async dispatch(
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    publish?: MergeDispatch,
  ) {
    if (isNativeGitHubMerge(intent)) throw new Error('The retained GitHub adapter is unavailable');
    return publish ? publish(intent, signal) : this.git.publish(worktree, intent, signal);
  }

  /** Accept only the exact prepared commit in the target's ancestry. */
  async reconcile(
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    acknowledged?: GitPublicationResult,
  ): Promise<GitPublicationResult> {
    if (isNativeGitHubMerge(intent)) throw new Error('The retained GitHub adapter is unavailable');
    if (acknowledged?.kind === 'published' && acknowledged.commit !== intent.landing)
      return discrepancy(acknowledged.commit);
    return this.confirm(worktree, intent, signal);
  }

  /** Require the independently reviewed tree and sole parent in upstream Git. */
  protected async confirm(
    worktree: string,
    publication: GitPublication,
    signal: AbortSignal,
  ): Promise<GitPublicationResult> {
    return (await this.git.observesLanding(worktree, publication, signal))
      ? { kind: 'published', commit: publication.landing }
      : missing();
  }
}

/** Keep forge observation separate from the Git proof of the resulting commit. */
export class NativeGitHubMerge extends GuardedGitMerge {
  /** Bind the admitted policy and receipt-scoped observation transport. */
  constructor(
    git: GitRepositoryService,
    private readonly binding: Extract<RepositoryMergeBinding, { adapter: 'github-pr' }>,
    private readonly observe: (
      intent: NativeGitHubMergeIntent,
      signal: AbortSignal,
    ) => Promise<GitPublicationResult>,
  ) {
    super(git);
  }

  /** Retain the review and source branch without inventing a landing commit. */
  override async prepare(
    _worktree: string,
    { draft, review, sourceBranch }: MergeBasis,
    signal: AbortSignal,
  ): Promise<NativeGitHubMergeIntent> {
    signal.throwIfAborted();
    const { contributor, message, ...bound } = draft;
    if (contributor) throw new Error('Imported work requires the guarded Git source transaction');
    if (!sourceBranch) throw new Error('The native merge requires the reviewed source branch');
    if (!message) throw new Error('The native merge requires the retained landing message');
    return { ...bound, ...this.binding, message, review, sourceBranch };
  }

  /** Dispatch native writes only through the caller's fenced publisher. */
  override async dispatch(
    _worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    publish?: MergeDispatch,
  ): Promise<GitPublicationResult> {
    if (!publish || !isNativeGitHubMerge(intent) || intent.policy !== this.binding.policy)
      throw new Error('Native merge requires its retained trusted, fenced publisher');
    return publish(intent, signal);
  }

  /** Verify the provider-produced commit and retain any divergent result. */
  override async reconcile(
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    acknowledged?: GitPublicationResult,
  ): Promise<GitPublicationResult> {
    if (!isNativeGitHubMerge(intent)) return super.reconcile(worktree, intent, signal);
    if (intent.policy !== this.binding.policy)
      throw new Error('The retained GitHub policy differs');
    const observed = reconcileMergeAcknowledgment(await this.observe(intent, signal), acknowledged);
    if (observed.kind !== 'published') return observed;
    const { remote, target, expectedTarget, reviewedSource, tree } = intent;
    const object = {
      remote,
      target,
      expectedTarget,
      reviewedSource,
      tree,
      landing: observed.commit,
    };
    const verified = await this.confirm(worktree, object, signal);
    const { providerRequest } = observed;
    return verified.kind === 'published'
      ? { ...verified, providerRequest }
      : discrepancy(observed.commit, providerRequest);
  }
}

/** Carry provider attribution forward and hold if two landing observations conflict. */
export function reconcileMergeAcknowledgment(
  observed: GitPublicationResult,
  acknowledged?: GitPublicationResult,
): GitPublicationResult {
  const providerRequest = acknowledged?.providerRequest ?? observed.providerRequest;
  if (
    acknowledged?.kind === 'published' &&
    observed.kind === 'published' &&
    acknowledged.commit !== observed.commit
  )
    return discrepancy(observed.commit, providerRequest);
  return providerRequest ? { ...observed, providerRequest } : observed;
}

function discrepancy(observedLanding: string, providerRequest?: string): GitPublicationResult {
  return {
    kind: 'uncertain',
    reason: 'The reported landing differs from the exact repository evidence',
    observedLanding,
    providerRequest,
  };
}

declare module 'cordis' {
  interface Context {
    repositoryMerge: RepositoryMergeAdapter;
  }
}

/** Compose the target-bound merge strategy separately from Git repository access. */
export function repositoryMergePlugin(
  adapter?: (git: GitRepositoryService) => RepositoryMergeAdapter,
) {
  return {
    inject: ['gitRepository'],
    apply(context: Context) {
      const git = context.gitRepository;
      context.provide('repositoryMerge', adapter?.(git) ?? new GuardedGitMerge(git));
    },
  };
}

export { GitHubMergePublisher } from './github-merge-publisher.js';
export { githubMergePolicy } from './github-merge-policy.js';
