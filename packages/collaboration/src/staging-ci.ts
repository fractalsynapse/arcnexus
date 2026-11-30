import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import {
  recordPolledChecks,
  successfulChecks,
  type ProviderCIRead,
  type ProviderCISnapshot,
} from './github-ci-coverage.js';
import type { ProviderCheck } from './check-failure.js';
import type { GitHubPullObservation, GitHubVerificationObserver } from './github-pull.js';

const requiredContext = z.object({
  context: z.string().min(1),
  integration_id: z.int().positive().nullish(),
});
const rules = z.array(z.object({ type: z.string(), parameters: z.unknown().optional() }));
const statusRule = z.object({ required_status_checks: z.array(requiredContext).nonempty() });

/** Use the existing GitHub CI polling interval for both PR and staging checks. */
export function waitForGitHubCI(signal: AbortSignal) {
  return setTimeout(5_000, undefined, { signal });
}

/** Read the applied check contexts so unrelated green checks cannot satisfy staging verification. */
export function stagingCheckRequirements(value: unknown) {
  const found = rules
    .parse(value)
    .flatMap(({ type, parameters }) =>
      type === 'required_status_checks' ? statusRule.parse(parameters).required_status_checks : [],
    );
  if (!found.length) throw new Error('The staging rule no longer names required CI checks');
  return found;
}

interface IntegratedCI {
  pinned: Pick<GitHubPullObservation, 'repository' | 'pr' | 'head'>;
  required: ReturnType<typeof stagingCheckRequirements>;
  read(
    evidence: GitHubPullObservation,
    prior?: ProviderCISnapshot,
  ): Promise<ProviderCIRead & { failed?: ProviderCheck; pendingSuites: readonly number[] }>;
  fault(check: ProviderCheck, evidence: GitHubPullObservation): Promise<Error>;
  observe?: GitHubVerificationObserver;
  signal: AbortSignal;
}

/** Verify exact post-merge CI outside the lease, with matched contexts and retained observations. */
export async function verifyIntegratedCI({
  pinned,
  required,
  read,
  fault,
  observe,
  signal,
}: IntegratedCI) {
  let previous: ProviderCISnapshot = { checks: [], suites: [], inventory: 'monotonic' };
  let history: GitHubPullObservation['earlierChecks'];
  for (;;) {
    const evidence: GitHubPullObservation = { ...pinned, earlierChecks: history };
    const checks = await read(evidence, previous);
    const failure = checks.failed ?? checks.progress.failure;
    if (failure) throw await fault(failure, evidence);
    if (
      successfulChecks(checks) &&
      required.every((item) => checks.checks.some(contextMatches(item)))
    )
      return observe?.(evidence, 'verified');
    previous = {
      checks: checks.observedChecks,
      suites: checks.suites,
      inventory: previous.inventory,
    };
    if (recordPolledChecks(evidence)) observe?.(evidence, 'pending');
    history = evidence.earlierChecks;
    await waitForGitHubCI(signal);
  }
}

function contextMatches(item: z.output<typeof requiredContext>) {
  return (check: ProviderCheck) =>
    (check.name ?? check.context) === item.context &&
    (!item.integration_id || check.appId === item.integration_id);
}
