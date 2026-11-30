import type { GitHub, GuardedMergeResult, PublishedPull } from '../../collaboration/src/index.js';
import type { Journal } from '../../coordination/src/index.js';
import type { Publication } from './publication.js';

type Lease = Parameters<Parameters<Journal['withStagingIntegration']>[0]>[0];

/** An external publication prerequisite that prevents any further staging effect. */
export class PublicationHold extends Error {}

/** Keep the verified receipt resumable while its merge provider is unavailable. */
export class StagingProviderUnavailable extends PublicationHold {}

/** The reviewed bytes need a new assembly and verdict against the observed staging head. */
export class StagingBaseMoved extends Error {
  evidence: readonly string[] = [];

  /** Retain both base identities for the engineering workflow. */
  constructor(
    target: string,
    readonly expected: string,
    readonly observed: string,
  ) {
    super(`The reviewed staging base moved: ${target}`);
  }
}

export type GuardedProvider = Pick<GitHub, 'confirm'> & {
  mergeExact?(pr: string, head: string, issue: string, parent: string): Promise<GuardedMergeResult>;
};

/** Guard staging mutations for one PR after verification finishes outside the lease. */
export class StagingEffect {
  /** Inject the accepted candidate and the trusted observations and effects it needs. */
  constructor(
    private readonly publication: Publication,
    private readonly provider: GuardedProvider,
    private readonly pr: string,
    private readonly observe: () => Promise<PublishedPull | undefined>,
    private readonly requireBase: () => Promise<void>,
    private readonly recordMerge: () => void,
    private readonly protectedMerge?: NonNullable<GuardedProvider['mergeExact']>,
  ) {}

  /** Reobserve both identities while holding staging authority before a provider action. */
  async integrate(lease: Lease, merged: boolean) {
    const pull = await this.observeExactPull();
    if (pull.state === 'merged' && pull.commit) return this.confirm(lease, pull.commit);
    if (lease.pending || merged || pull.state !== 'open') throw this.unresolved();
    await this.requireBase();
    const { provider, pr } = this;
    const merge = this.protectedMerge ?? provider.mergeExact?.bind(provider);
    if (!merge)
      throw new StagingProviderUnavailable(
        `Staging integration requires a provider operation that guarantees the PR head and exact reviewed staging base: ${pr}`,
      );
    return this.merge(lease, merge);
  }

  /** Clear a marker only for a definite atomic refusal or a confirmed exact merge. */
  private async merge(lease: Lease, mergeExact: NonNullable<GuardedProvider['mergeExact']>) {
    this.recordMerge();
    await lease.begin();
    const { head, issue, parent, target } = this.publication;
    const result = await mergeExact(this.pr, head, issue, parent).catch(async (cause: unknown) => ({
      kind: 'merged' as const,
      commit: await this.reconcile(cause),
    }));
    if (result.kind !== 'merged') {
      await lease.resolved();
      if (result.kind === 'refused') throw new StagingProviderUnavailable(result.reason);
      if (result.observedBase === parent)
        throw new PublicationHold(
          `Observe the staging base after an inconsistent atomic merge response: ${this.pr}`,
        );
      throw new StagingBaseMoved(target, parent, result.observedBase);
    }
    return this.confirm(lease, result.commit, true);
  }

  /** Clear uncertainty only when the provider proves this exact merge effect. */
  private async confirm(lease: Lease, commit: string, attempted = false) {
    const { candidate, target, parent } = this.publication;
    try {
      await this.provider.confirm(commit, candidate, target, parent);
    } catch (cause) {
      throw new PublicationHold(
        `Confirm the merged tree and exact reviewed staging parent at ${this.pr}`,
        { cause },
      );
    }
    if (lease.pending || attempted) await lease.resolved();
    return { pr: this.pr, commit };
  }

  /** Require the retained pull request and keep unavailable or mismatched state in a hold. */
  private async observeExactPull() {
    try {
      const pull = await this.observe();
      if (pull?.url === this.pr) return pull;
    } catch (cause) {
      throw this.unresolved(cause);
    }
    throw this.unresolved();
  }

  /** Treat a transport failure as uncertain until the exact upstream merge is visible. */
  private async reconcile(cause: unknown) {
    try {
      const pull = await this.observeExactPull();
      if (pull.state === 'merged' && pull.commit) return pull.commit;
    } catch (reconciliation) {
      throw this.unresolved(
        new AggregateError([cause, reconciliation], 'Provider merge and reconciliation failed'),
      );
    }
    throw this.unresolved(cause);
  }

  /** State what must be reconciled before another staging merge can start. */
  private unresolved(cause?: unknown) {
    return new PublicationHold(
      `Reconcile the unresolved staging merge at ${this.pr} before retrying; the provider has not confirmed the merge`,
      { cause },
    );
  }
}
