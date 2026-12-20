import { textDigest, type QualityScope } from '../../foundation/src/index.js';
import type { StagingLanding } from '../../coordination/src/index.js';

export interface FailedStagingCheck {
  id: string;
  status: number | string;
  log: string;
  diagnostic?: string;
  selection?: QualityScope;
  signature?: string;
}

export type StagingFailureLanding = StagingLanding & { receipt: string };

/** Carry the exact failed landing and its actionable checks back to the original workflow. */
export class StagingCheckFailure extends Error {
  readonly identity: string;
  readonly diagnosis: string;

  /** Keep retry identity independent of log locations and transient provider envelopes. */
  constructor(
    readonly landing: StagingFailureLanding,
    readonly checks: readonly FailedStagingCheck[],
    readonly evidence: readonly string[],
  ) {
    super(`Required staging checks failed: ${checks.map(({ id }) => id).join(', ')}`);
    this.diagnosis = textDigest(
      JSON.stringify(
        checks.map(({ id, status, signature, diagnostic }) => [
          id,
          status,
          signature ?? diagnostic ?? null,
        ]),
      ),
    );
    this.identity = textDigest(
      JSON.stringify([
        landing.receipt,
        landing.target,
        landing.commit,
        landing.policy,
        this.diagnosis,
      ]),
    );
  }

  /** Identify the exact commit the failed check observed. */
  get commit() {
    return this.landing.commit;
  }

  /** Reconstruct the prior independently reviewed basis. */
  get parent() {
    return this.landing.parent;
  }

  /** Compare the actual Git tree across correction attempts. */
  get tree() {
    return this.landing.tree;
  }

  /** Scope the repair to the held destination. */
  get target() {
    return this.landing.target;
  }

  /** Reuse the original work record. */
  get issue() {
    return this.landing.issue;
  }

  /** Reopen the originating receipt, including its approval decisions. */
  get receipt() {
    return this.landing.receipt;
  }

  /** Preserve the original collaboration record. */
  get review() {
    return this.landing.review;
  }

  /** Use the same policy captured before the external effect. */
  get policy() {
    return this.landing.policy;
  }
}
