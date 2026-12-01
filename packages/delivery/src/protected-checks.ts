import type { Capture } from '../../architecture/src/index.js';
import {
  combineStagingRequirements,
  GitHubCheckFailure,
  type StagingCIPolicy,
  type ChecksProvider,
} from '../../collaboration/src/index.js';
import { stagingAuthority, verifyLandedChecks, type HostTask } from '../../execution/src/index.js';
import type { Publication } from './publication.js';
import { StagingProviderUnavailable } from './staging-integration.js';

interface StagingPolicy {
  head: string;
  parent: string;
  external: StagingCIPolicy;
}

/** Preserve the applicable hosted post-merge policy before any upstream effect. */
export class ProtectedChecks {
  /** Bind captured check authority and the current scoped provider observation. */
  private constructor(
    private readonly task: HostTask,
    private readonly publication: Publication,
    private readonly signal: AbortSignal,
    private readonly authority: Capture,
    readonly external: StagingCIPolicy,
    private readonly provider: ChecksProvider['staging'],
  ) {}

  /** Observe required CI and resolve native declarations from the reviewed destination. */
  static async prepare(
    task: HostTask,
    publication: Publication,
    signal: AbortSignal,
    checks: ChecksProvider,
  ) {
    try {
      const authority = await stagingAuthority(task, publication.parent, signal);
      const external = await recordRequirements(task, publication, checks.staging);
      if (!external.length && !authority.project.checks?.staging?.length)
        throw new Error('No native staging checks or required external CI are declared');
      return new ProtectedChecks(task, publication, signal, authority, external, checks.staging);
    } catch (cause) {
      signal.throwIfAborted();
      throw new StagingProviderUnavailable(`Observe the staging check policy: ${String(cause)}`, {
        cause,
      });
    }
  }

  /** Verify the integrated object after the short staging lease has been released. */
  async verify(pr: string, commit: string) {
    const { task, signal, publication, authority } = this;
    const { target } = publication;
    task.note({ protectedStagingIntegrated: { pr, commit, target } });
    try {
      const checks = passedChecks(await verifyLandedChecks(task, authority, commit, signal));
      const external = await recordRequirements(task, publication, this.provider);
      await this.provider.verify(pr, commit, external, (observation, state) =>
        task.note({ protectedStagingChecks: observation, state }),
      );
      task.note({
        protectedStagingVerified: {
          pr,
          commit,
          target,
          host: checks,
          external,
        },
      });
    } catch (error) {
      signal.throwIfAborted();
      throw retainFailure(task, { pr, commit, target }, error);
    }
  }
}

function passedChecks(checks: Awaited<ReturnType<typeof verifyLandedChecks>>) {
  const failures = checks.filter(({ status, diagnostic }) => status !== 0 || diagnostic);
  if (failures.length)
    throw new Error(
      failures.map(({ id, log }) => `Staging check ${id} failed. Evidence ${log}`).join('\n'),
    );
  return checks.map(({ id, log }) => ({ id, log }));
}

/** Keep earlier required contexts for this integration when a resumed observation changes. */
async function recordRequirements(
  task: HostTask,
  publication: Publication,
  provider: ChecksProvider['staging'],
) {
  const { head, parent, target } = publication;
  const current = await provider.policy(target);
  const prior = task
    .observations<{ protectedStagingPolicy?: StagingPolicy }>()
    .findLast(
      ({ protectedStagingPolicy: policy }) => policy?.head === head && policy.parent === parent,
    )?.protectedStagingPolicy;
  const external = combineStagingRequirements(prior?.external ?? [], current);
  task.note({ protectedStagingPolicy: { head, parent, external } });
  return external;
}

function retainFailure(
  task: HostTask,
  integrated: { pr: string; commit: string; target: string },
  cause: unknown,
) {
  const reason = 'Verify post-merge checks for the integrated staging commit';
  const evidence = task.store(
    'staging-post-merge-failure.log',
    cause instanceof GitHubCheckFailure ? cause.log : String(cause),
  );
  task.note({ protectedStagingHold: { ...integrated, reason, evidence } });
  return new StagingProviderUnavailable(reason, { cause });
}
