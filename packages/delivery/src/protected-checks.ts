import { stagingOperations, type Capture } from '../../architecture/src/index.js';
import {
  combineStagingRequirements,
  GitHubCheckFailure,
  type StagingCIPolicy,
  type ChecksProvider,
} from '../../collaboration/src/index.js';
import {
  checkFailureSignature,
  stagingAuthority,
  verifyLandedChecks,
  type HostTask,
} from '../../execution/src/index.js';
import { checkMatches, textDigest } from '../../foundation/src/index.js';
import { missingStagingPolicy, type StagingLanding } from '../../coordination/src/index.js';
import type { Publication } from './publication.js';
import type { StagingProof } from './git-delivery.js';
import { MissingStagingPolicy, StagingProviderUnavailable } from './staging-integration.js';
import {
  StagingCheckFailure,
  type FailedStagingCheck,
  type StagingFailureLanding,
} from './landed-failure.js';

interface StagingPolicy {
  head: string;
  parent: string;
  external: StagingCIPolicy;
  identity?: string;
  native?: readonly string[];
}

/** Preserve a trusted staging policy before integration, then assess the exact landing. */
export class ProtectedChecks {
  /** Bind captured check authority and the applicable provider policy. */
  private constructor(
    private readonly task: HostTask,
    private readonly publication: Publication,
    private readonly signal: AbortSignal,
    private readonly authority: Capture,
    private readonly policy: StagingPolicy & { identity: string; native: readonly string[] },
    private readonly provider: ChecksProvider['staging'],
  ) {}

  /** Observe required CI and resolve native operations from the reviewed staging parent. */
  static async prepare(
    task: HostTask,
    publication: Publication,
    signal: AbortSignal,
    checks: ChecksProvider,
  ) {
    try {
      const authority = await stagingAuthority(
        task,
        publication.parent,
        signal,
        publication.candidate,
      );
      const native = stagingOperations(authority);
      const policy = await recordRequirements(task, publication, checks.staging, native);
      return new ProtectedChecks(task, publication, signal, authority, policy, checks.staging);
    } catch (cause) {
      signal.throwIfAborted();
      if (cause instanceof MissingStagingPolicy) throw cause;
      throw new StagingProviderUnavailable(`Observe the staging check policy: ${String(cause)}`, {
        cause,
      });
    }
  }

  /** Expose the captured external checks to the separate premerge review path. */
  get external() {
    return this.policy.external;
  }

  /** Bind the durable check barrier to the exact admitted PR and its repair link. */
  proof(review: string): StagingProof {
    return {
      issue: this.publication.issue,
      review,
      policy: this.policy.identity,
      correction: this.publication.correction,
    };
  }

  /** Verify the landed revision outside the short lease, resuming durable decisions directly. */
  async verify(review: string, commit: string) {
    const { task, signal, publication } = this;
    const landing = {
      target: publication.target,
      parent: publication.parent,
      tree: publication.candidate,
      commit,
      ...this.proof(review),
    };
    const retained = retainedCheck(task, landing, this.policy);
    if (retained instanceof StagingCheckFailure) return this.fail(retained, true);
    if (retained) return this.release(landing);
    try {
      await this.requireBarrier(landing);
      task.note({ protectedStagingIntegrated: { pr: review, commit, target: landing.target } });
      const host = await this.check(landing);
      task.note({
        protectedStagingVerified: { ...landing, pr: review, host, external: this.external },
      });
      await this.release(landing);
    } catch (cause) {
      signal.throwIfAborted();
      if (cause instanceof StagingCheckFailure) return this.fail(cause);
      throw retainUnavailable(task, landing, cause);
    }
  }

  /** Distinguish a conclusively failed required check from missing provider evidence. */
  private async check(landing: StagingLanding) {
    const { task, authority, signal } = this;
    const results = await verifyLandedChecks(task, authority, landing.commit, signal);
    const { failed, unavailable } = classifyHostChecks(task, results);
    if (failed.length) throw this.failure(landing, failed);
    if (unavailable.length)
      throw new Error(
        `Staging checks unavailable: ${unavailable.map(({ command, log }) => `${command} (${log})`).join(', ')}`,
      );
    await this.checkExternal(landing);
    return results.map(({ command, log }) => ({ id: command, log }));
  }

  /** Report a failed external check only when it matches the pinned required context. */
  private async checkExternal(landing: StagingLanding) {
    const { task, external } = this;
    try {
      await this.provider.verify(landing.review, landing.commit, external, (observation, state) =>
        task.note({ protectedStagingChecks: observation, state }),
      );
    } catch (cause) {
      if (
        !(cause instanceof GitHubCheckFailure) ||
        !matchesRequiredCheck(cause, external) ||
        cause.head !== landing.commit
      )
        throw cause;
      const log = task.store('staging-provider-check-failure.log', cause.log);
      const { check } = cause;
      const id = check.name ?? check.context!;
      throw this.failure(landing, [
        {
          id,
          status: check.conclusion ?? check.state ?? 'failed',
          log,
          signature: checkFailureSignature(log, task),
        },
      ]);
    }
  }

  /** Bind a real failure to the original hosted receipt. */
  private failure(landing: StagingLanding, checks: readonly FailedStagingCheck[]) {
    const receipt = this.task.journal.stagingReceipt;
    if (!receipt) throw new Error('No hosted receipt owns the confirmed staging failure');
    return new StagingCheckFailure(
      { ...landing, receipt },
      checks,
      checks.map(({ log }) => log),
    );
  }

  /** Recover a journaled failure across a crash between evidence and barrier updates. */
  private async fail(error: StagingCheckFailure, retained = false): Promise<never> {
    const { task, signal } = this;
    if (!retained)
      task.note({
        stagingCheckFailure: {
          identity: error.identity,
          landing: error.landing,
          checks: error.checks,
          evidence: error.evidence,
        },
      });
    await task.journal.withStagingIntegration(
      (lease) => lease.failed(error.landing, error.identity),
      signal,
    );
    throw error;
  }

  /** Require the unverified current target before starting new post-merge work. */
  private requireBarrier(landing: StagingLanding) {
    const { task, signal } = this;
    return task.journal.withStagingIntegration(async (lease) => {
      const barrier = await lease.barrier(landing.target);
      if (
        barrier?.commit !== landing.commit ||
        barrier.receipt !== task.journal.stagingReceipt ||
        barrier.task !== task.journal.taskID ||
        barrier.policy !== landing.policy
      )
        throw new Error('The exact landed commit has no matching staging check barrier');
    }, signal);
  }

  /** Retry completion after success without interfering with a later landing. */
  private release(landing: StagingLanding) {
    return this.task.journal.withStagingIntegration(async (lease) => {
      const barrier = await lease.barrier(landing.target);
      if (barrier?.commit === landing.commit) await lease.verified(landing);
    }, this.signal);
  }
}

/** Retain one immutable policy per independently reviewed publication attempt. */
async function recordRequirements(
  task: HostTask,
  { head, parent, target }: Publication,
  provider: ChecksProvider['staging'],
  native: readonly string[],
) {
  const prior = task
    .observations<{ protectedStagingPolicy?: StagingPolicy }>()
    .findLast(
      ({ protectedStagingPolicy: policy }) => policy?.head === head && policy.parent === parent,
    )?.protectedStagingPolicy;
  if (prior?.identity && prior.native) {
    if (JSON.stringify(native) !== JSON.stringify(prior.native))
      throw new Error('The captured staging check policy changed');
    return { ...prior, identity: prior.identity, native: prior.native };
  }
  const external = combineStagingRequirements(prior?.external ?? [], await provider.policy(target));
  if (!external.length && !native.length) throw new MissingStagingPolicy(missingStagingPolicy);
  const identity = textDigest(JSON.stringify([parent, target, native, external]));
  const policy = { head, parent, identity, native, external };
  task.note({ protectedStagingPolicy: policy });
  return policy;
}

interface VerifiedObservation {
  commit: string;
  target: string;
  pr: string;
  policy?: string;
  issue?: string;
  parent?: string;
  tree?: string;
  host: Array<{ id: string }>;
  external: StagingCIPolicy;
}

function retainedCheck(task: HostTask, landing: StagingLanding, policy: StagingPolicy) {
  const events = task.observations<{
    protectedStagingVerified?: VerifiedObservation;
    stagingCheckFailure?: {
      landing: StagingFailureLanding;
      checks: FailedStagingCheck[];
      evidence: string[];
    };
  }>();
  const verified = events.some(
    ({ protectedStagingVerified: result }) =>
      result && matchesVerification(result, landing, policy),
  );
  if (verified) return true;
  const failed = events.findLast(
    ({ stagingCheckFailure: result }) =>
      result?.landing.commit === landing.commit && result.landing.policy === landing.policy,
  )?.stagingCheckFailure;
  return failed && new StagingCheckFailure(failed.landing, failed.checks, failed.evidence);
}

function matchesVerification(
  result: VerifiedObservation,
  landing: StagingLanding,
  policy: StagingPolicy,
) {
  if (
    result.commit !== landing.commit ||
    result.target !== landing.target ||
    result.pr !== landing.review
  )
    return false;
  if (result.policy !== undefined)
    return (
      result.policy === landing.policy &&
      result.parent === landing.parent &&
      result.tree === landing.tree &&
      result.issue === landing.issue
    );
  return (
    JSON.stringify(result.host?.map(({ id }) => id)) === JSON.stringify(policy.native) &&
    JSON.stringify(result.external) === JSON.stringify(policy.external)
  );
}

function classifyHostChecks(
  task: HostTask,
  results: Awaited<ReturnType<typeof verifyLandedChecks>>,
) {
  const failed: FailedStagingCheck[] = [];
  const unavailable = [];
  for (const check of results) {
    if (checkMatches(check)) continue;
    if (typeof check.status === 'number' && checkMatches(check, 'fail'))
      failed.push({
        ...check,
        id: check.command,
        status: check.status,
        signature: checkFailureSignature(check.log, task),
      });
    else unavailable.push(check);
  }
  return { failed, unavailable };
}

function matchesRequiredCheck(cause: GitHubCheckFailure, policy: StagingCIPolicy) {
  const { check } = cause;
  return policy.some(
    ({ context, integration_id }) =>
      context === (check.name ?? check.context) &&
      (!integration_id || integration_id === check.appId),
  );
}

function retainUnavailable(task: HostTask, landing: StagingLanding, cause: unknown) {
  const reason = 'Verify post-merge checks for the integrated staging commit';
  const evidence = task.store(
    'staging-post-merge-failure.log',
    cause instanceof GitHubCheckFailure ? cause.log : String(cause),
  );
  task.note({ protectedStagingHold: { ...landing, pr: landing.review, reason, evidence } });
  return new StagingProviderUnavailable(reason, { cause });
}
