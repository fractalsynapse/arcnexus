import type { Context } from 'cordis';
import { isDeepStrictEqual } from 'node:util';
import type {
  GitPublication,
  GitPublicationDraft,
  GitPublicationResult,
  GitRepositoryService,
} from '../../collaboration/src/index.js';
import type { Journal, StagingIntegration } from '../../coordination/src/index.js';
import {
  PublicationHold,
  StagingBaseMoved,
  StagingProviderUnavailable,
} from './staging-integration.js';

export type GitDispatch = (
  publication: GitPublication,
  signal: AbortSignal,
) => Promise<GitPublicationResult>;

type GitPublicationEvent = { gitPublication: GitPublication } | { gitLandingConfirmed: string };

interface GitPublicationHistory {
  gitPublication?: GitPublication;
  gitLandingConfirmed?: string;
}

export interface GitPublicationJournal extends Pick<
  Journal,
  'withStagingIntegration' | 'events' | 'retained'
> {
  record(event: GitPublicationEvent): void;
}

/** Fence a prepared Git effect without depending on collaboration record state. */
class GitDelivery {
  /** Bind only the trusted capability that can observe and write the target ref. */
  constructor(private readonly repository: GitRepositoryService) {}

  /** Land the independently accepted candidate using the existing repository fence. */
  async land(
    journal: GitPublicationJournal,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
    publish: GitDispatch = this.repository.publish.bind(this.repository, worktree),
  ) {
    return journal.withStagingIntegration(
      (lease) => this.integrate(journal, lease, worktree, draft, signal, publish),
      signal,
    );
  }

  /** Inspect a prior Git effect without attempting a new write or waiting for forge checks. */
  async reconcile(
    journal: GitPublicationJournal,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
  ) {
    return journal.withStagingIntegration(async (lease) => {
      const { publication, confirmed } = retainedLanding(journal, draft);
      const landed = await this.recover(journal, lease, worktree, signal, publication, confirmed);
      if (lease.pending && !landed) throw unresolved();
      return landed;
    }, signal);
  }

  /** Match the exact journaled intent before confirming or starting a staging effect. */
  private async integrate(
    journal: GitPublicationJournal,
    lease: StagingIntegration,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
    publish: GitDispatch,
  ) {
    const { publication, confirmed } = retainedLanding(journal, draft);
    const landed = await this.recover(journal, lease, worktree, signal, publication, confirmed);
    if (landed) return landed;
    if (lease.pending) throw unresolved();
    const prepared = await this.prepare(journal, worktree, draft, signal, publication);
    signal.throwIfAborted();
    const landing = await this.dispatch(lease, worktree, prepared, signal, publish);
    return confirm(journal, lease, landing);
  }

  /** Match a retained dispatch with exact Git evidence before releasing its marker. */
  private async recover(
    journal: GitPublicationJournal,
    lease: StagingIntegration,
    worktree: string,
    signal: AbortSignal,
    publication?: GitPublication,
    confirmed = false,
  ) {
    if (!publication) return undefined;
    if (await this.observe(worktree, publication, signal))
      return confirm(journal, lease.pending ? lease : undefined, publication.landing, confirmed);
    if (confirmed) throw unresolved();
  }

  /** Retain the prepared commit before the staging dispatch marker can be opened. */
  private async prepare(
    journal: GitPublicationJournal,
    worktree: string,
    draft: GitPublicationDraft,
    signal: AbortSignal,
    retained?: GitPublication,
  ) {
    const landing = await this.repository
      .prepare(worktree, draft, signal)
      .catch((cause: unknown) => {
        signal.throwIfAborted();
        throw new StagingProviderUnavailable('Prepare the exact reviewed Git landing', { cause });
      });
    if (retained && retained.landing !== landing)
      throw unresolved(new Error('The prepared commit differs from the retained landing'));
    const publication = { ...draft, landing };
    if (!retained) journal.record({ gitPublication: publication });
    return publication;
  }

  /** Keep the marker through an uncertain or interrupted effect until exact observation. */
  private async dispatch(
    lease: StagingIntegration,
    worktree: string,
    publication: GitPublication,
    signal: AbortSignal,
    publish: GitDispatch,
  ) {
    await lease.begin();
    const result = await publish(publication, signal).catch((cause: unknown) => {
      signal.throwIfAborted();
      return { kind: 'uncertain' as const, reason: String(cause) };
    });
    if (result.kind === 'refused' || result.kind === 'stale') {
      await lease.resolved();
      throw rejected(publication, result);
    }
    if (result.kind === 'published' && result.commit !== publication.landing)
      throw unresolved(new Error('Git acknowledged a different landing commit'));
    if (!(await this.observe(worktree, publication, signal)))
      throw unresolved(result.kind === 'uncertain' ? new Error(result.reason) : undefined);
    return publication.landing;
  }

  /** Translate unavailable observation into a resumable integration hold. */
  private async observe(worktree: string, publication: GitPublication, signal: AbortSignal) {
    try {
      return await this.repository.observesLanding(worktree, publication, signal);
    } catch (cause) {
      signal.throwIfAborted();
      throw unresolved(cause);
    }
  }
}

/** Restore the latest publication for the same immutable source and staging target. */
function retainedLanding(journal: GitPublicationJournal, draft: GitPublicationDraft) {
  const prior = journal.retained?.events ?? [];
  const records = [...prior, ...journal.events()] as GitPublicationHistory[];
  const publication = records.findLast((event) => event?.gitPublication)?.gitPublication;
  if (!publication || !isDeepStrictEqual({ ...draft, landing: publication.landing }, publication))
    return {};
  const confirmed = records.some((event) => event?.gitLandingConfirmed === publication.landing);
  return { publication, confirmed };
}

/** Retain proof before releasing a marker, including recovery after a lost acknowledgment. */
async function confirm(
  journal: GitPublicationJournal,
  lease: StagingIntegration | undefined,
  landing: string,
  confirmed = false,
) {
  if (!confirmed) journal.record({ gitLandingConfirmed: landing });
  await lease?.resolved();
  return landing;
}

function rejected(
  publication: GitPublication,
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

function unresolved(cause?: unknown) {
  return new StagingProviderUnavailable(
    'Reconcile the exact Git landing on staging before retrying',
    { cause },
  );
}

declare module 'cordis' {
  interface Context {
    gitDelivery: GitDelivery;
  }
}

/** Bind Delivery to the chosen Git repository independently of tracking and review. */
export const gitDeliveryPlugin = {
  inject: ['gitRepository'],
  apply(context: Context) {
    context.provide('gitDelivery', new GitDelivery(context.gitRepository));
  },
};
