import type { Context } from 'cordis';
import { isDeepStrictEqual } from 'node:util';
import {
  isNativeGitHubMerge,
  mergeIntentEvent,
  repositoryMergePlugin,
  type GitPublicationDraft,
  type GitPublicationResult,
  type MergeDispatch,
  type RepositoryMergeAdapter,
  type RepositoryMergeIntent,
  type RetainedRepositoryMerge,
} from '../../collaboration/src/index.js';
import type {
  Journal,
  StagingAttempt,
  StagingIntegration,
  StagingLanding,
} from '../../coordination/src/index.js';
import {
  PublicationHold,
  StagingBaseMoved,
  StagingProviderUnavailable,
} from './staging-integration.js';

type GitPublicationEvent = RetainedRepositoryMerge & {
  gitLandingConfirmed?: string;
  gitMergeRequest?: { intent: RepositoryMergeIntent; identity: string };
  gitMergeDiscrepancy?: { intent: RepositoryMergeIntent; commit: string; reason: string };
};

export interface StagingProof extends Pick<StagingAttempt, 'issue' | 'correction'> {
  review: string;
  policy: string;
  sourceBranch?: string;
}

type Effect = { draft: GitPublicationDraft; proof: StagingProof; signal: AbortSignal };

export interface GitPublicationJournal extends Pick<
  Journal,
  'withStagingIntegration' | 'events' | 'retained'
> {
  record(event: GitPublicationEvent): void;
}

/** Fence an exact repository merge without depending on collaboration record state. */
class GitDelivery {
  /** Bind observations and writes to the selected merge strategy. */
  constructor(private readonly merge: RepositoryMergeAdapter) {}

  /** Land the independently accepted candidate using the existing repository fence. */
  async land(
    journal: GitPublicationJournal,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
    proof: StagingProof,
    publish?: MergeDispatch,
  ) {
    return journal.withStagingIntegration(
      (lease) => this.integrate(journal, lease, worktree, { draft, proof, signal }, publish),
      signal,
    );
  }

  /** Inspect a prior effect without attempting a second write. */
  async reconcile(
    journal: GitPublicationJournal,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
    proof: StagingProof,
  ) {
    return journal.withStagingIntegration(async (lease) => {
      const landed = await this.recover(journal, lease, worktree, { draft, proof, signal });
      if (!landed) await this.requireClearEffect(lease);
      return landed;
    }, signal);
  }

  /** Match the journaled intent before confirming or starting a staging effect. */
  private async integrate(
    journal: GitPublicationJournal,
    lease: StagingIntegration,
    worktree: string,
    effect: Effect,
    publish?: MergeDispatch,
  ) {
    const { draft, proof, signal } = effect;
    const landed = await this.recover(journal, lease, worktree, effect);
    if (landed) return landed;
    await this.requireClearEffect(lease);
    await lease.authorize({ target: draft.target, parent: draft.expectedTarget, ...proof });
    const retained = retainedLanding(journal, draft);
    const prepared = await this.prepare(journal, worktree, effect, retained.intent);
    signal.throwIfAborted();
    const commit = await this.dispatch(journal, lease, worktree, prepared, signal, publish);
    return confirm(journal, lease, prepared, commit, proof, true, false);
  }

  /** Permit a new attempt only when the database proves no publisher claimed the effect. */
  private async requireClearEffect(lease: StagingIntegration) {
    if (lease.pending && !(await lease.releaseUnclaimed?.())) throw unresolved();
  }

  /** Match retained publication and, for native PRs, provider attribution with Git proof. */
  private async recover(
    journal: GitPublicationJournal,
    lease: StagingIntegration,
    worktree: string,
    { draft, proof, signal }: Effect,
  ) {
    const { intent, confirmed } = retainedLanding(journal, draft);
    if (!intent) return;
    if (isNativeGitHubMerge(intent)) {
      if (intent.review !== proof.review || intent.sourceBranch !== proof.sourceBranch)
        throw unresolved(new Error('The retained native review or source branch differs'));
      if (!lease.pending && !confirmed) return;
    }
    const observed = await this.observe(journal, worktree, intent, signal);
    if (observed.kind !== 'published')
      return reconcileUnpublished(lease, intent, observed, confirmed);
    if (confirmed && confirmed !== observed.commit) throw unresolved();
    return confirm(
      journal,
      lease,
      intent,
      observed.commit,
      proof,
      lease.pending,
      Boolean(confirmed),
    );
  }

  /** Retain the selected strategy and exact immutable arguments before opening the effect. */
  private async prepare(
    journal: GitPublicationJournal,
    worktree: string,
    { draft, proof, signal }: Effect,
    retained?: RepositoryMergeIntent,
  ) {
    const { review, sourceBranch } = proof;
    const intent = await this.merge
      .prepare(worktree, { draft, review, sourceBranch }, signal)
      .catch((cause: unknown) => {
        signal.throwIfAborted();
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new StagingProviderUnavailable('Prepare the exact reviewed Git landing. ' + reason, {
          cause,
        });
      });
    if (retained && !isDeepStrictEqual(retained, intent))
      throw unresolved(new Error('The prepared intent differs from the retained merge'));
    if (!retained) journal.record(mergeIntentEvent(intent));
    return intent;
  }

  /** Keep the marker through interruption, uncertainty and any divergent landing. */
  private async dispatch(
    journal: GitPublicationJournal,
    lease: StagingIntegration,
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    publish?: MergeDispatch,
  ) {
    await lease.begin();
    const result = await this.merge
      .dispatch(worktree, intent, signal, publish)
      .catch((cause: unknown) => {
        signal.throwIfAborted();
        return { kind: 'uncertain' as const, reason: String(cause) };
      });
    if ('providerRequest' in result)
      rememberProviderRequest(journal, intent, result.providerRequest);
    if (result.kind === 'refused' || result.kind === 'stale') {
      await lease.resolved();
      throw rejected(intent, result);
    }
    const observed = await this.observe(journal, worktree, intent, signal, result);
    if (observed.kind !== 'published')
      throw unresolved(undefined, result.kind === 'uncertain' ? result.reason : undefined);
    return observed.commit;
  }

  /** Keep divergence in the journal and translate unavailable observations into named holds. */
  private async observe(
    journal: GitPublicationJournal,
    worktree: string,
    intent: RepositoryMergeIntent,
    signal: AbortSignal,
    acknowledged?: GitPublicationResult,
  ) {
    try {
      const result = await this.merge.reconcile(worktree, intent, signal, acknowledged);
      rememberProviderRequest(journal, intent, result.providerRequest);
      if (result.kind === 'uncertain' && result.observedLanding)
        journal.record({
          gitMergeDiscrepancy: { intent, commit: result.observedLanding, reason: result.reason },
        });
      return result;
    } catch (cause) {
      signal.throwIfAborted();
      throw unresolved(cause);
    }
  }
}

/** Copy gateway evidence into the journal before replacing the short-lived publication marker. */
function rememberProviderRequest(
  journal: GitPublicationJournal,
  intent: RepositoryMergeIntent,
  identity?: string,
) {
  if (!identity) return;
  const known = [...(journal.retained?.events ?? []), ...journal.events()] as GitPublicationEvent[];
  if (
    !known.some(
      ({ gitMergeRequest }) =>
        gitMergeRequest?.identity === identity && isDeepStrictEqual(gitMergeRequest.intent, intent),
    )
  )
    journal.record({ gitMergeRequest: { intent, identity } });
}

/** Restore the latest retained publication attempt for the immutable basis. */
function retainedLanding(journal: GitPublicationJournal, draft: GitPublicationDraft) {
  const prior = journal.retained?.events ?? [];
  const records = [...prior, ...journal.events()] as GitPublicationEvent[];
  const event = records.findLast((entry) => entry?.gitPublication || entry?.gitMergeIntent);
  const intent = event?.gitPublication ?? event?.gitMergeIntent;
  if (!intent || !matchMergeDraft(intent, draft)) return {};
  const confirmed = isNativeGitHubMerge(intent)
    ? records.findLast((entry) => isDeepStrictEqual(entry?.gitMergeLanded?.intent, intent))
        ?.gitMergeLanded?.commit
    : records.findLast((entry) => entry?.gitLandingConfirmed === intent.landing)
        ?.gitLandingConfirmed;
  return { intent, confirmed };
}

/** Retain proof before releasing a marker, including recovery after a lost acknowledgment. */
async function confirm(
  journal: GitPublicationJournal,
  lease: StagingIntegration,
  intent: RepositoryMergeIntent,
  commit: string,
  proof: StagingProof,
  pending: boolean,
  confirmed: boolean,
) {
  const { expectedTarget: parent, target, tree } = intent;
  if (!confirmed) {
    journal.record({
      gitLandingConfirmed: commit,
      ...(isNativeGitHubMerge(intent) && { gitMergeLanded: { intent, commit } }),
    });
  }
  const { issue, review, policy } = proof;
  const result: StagingLanding = { commit, parent, target, tree, issue, review, policy };
  const held = await lease.barrier(target);
  if (pending || (held?.commit === commit && held.policy === 'legacy'))
    await lease.confirmed({ ...result, correction: proof.correction });
  return commit;
}

/** Compare the immutable draft without using adapter-specific data as source authority. */
function matchMergeDraft(intent: RepositoryMergeIntent, draft: GitPublicationDraft) {
  const { remote, target, expectedTarget, reviewedSource, tree, message } = intent;
  const contributor = isNativeGitHubMerge(intent) ? undefined : intent.contributor;
  return isDeepStrictEqual(
    { remote, target, expectedTarget, reviewedSource, tree, message, contributor },
    { ...draft, message: draft.message, contributor: draft.contributor },
  );
}

/** Release only a proven refusal with no previously confirmed effect. */
async function reconcileUnpublished(
  lease: StagingIntegration,
  intent: RepositoryMergeIntent,
  observed: Exclude<GitPublicationResult, { kind: 'published' }>,
  confirmed?: string,
) {
  if (confirmed || (observed.kind === 'uncertain' && observed.observedLanding)) throw unresolved();
  if (lease.pending && (observed.kind === 'refused' || observed.kind === 'stale')) {
    await lease.resolved();
    throw rejected(intent, observed);
  }
}

function rejected(
  publication: RepositoryMergeIntent,
  result: Extract<GitPublicationResult, { kind: 'stale' | 'refused' }>,
) {
  if (result.kind === 'refused') return new StagingProviderUnavailable(result.reason);
  if (result.branch === publication.target)
    return result.observed
      ? new StagingBaseMoved(publication.target, publication.expectedTarget, result.observed)
      : new PublicationHold('The reviewed staging branch is unavailable');
  return new PublicationHold(
    'The contributor source changed. Authorize its current head before retrying.',
  );
}

function unresolved(cause?: unknown, reason?: string) {
  return new StagingProviderUnavailable(
    'Reconcile the exact Git landing on staging before retrying' + (reason ? ': ' + reason : ''),
    { cause },
  );
}

declare module 'cordis' {
  interface Context {
    gitDelivery: GitDelivery;
  }
}

/** Compose Delivery with the independently selected Collaboration adapter. */
export function gitDeliveryWithMerge(adapter?: Parameters<typeof repositoryMergePlugin>[0]) {
  return async (context: Context) => {
    await context.use(repositoryMergePlugin(adapter));
    await context.use({
      inject: ['repositoryMerge'],
      apply(scope: Context) {
        scope.provide('gitDelivery', new GitDelivery(scope.repositoryMerge));
      },
    });
  };
}

export const gitDeliveryPlugin = gitDeliveryWithMerge();
