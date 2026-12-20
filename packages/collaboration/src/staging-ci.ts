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
const classicPolicy = z.object({
  name: z.string(),
  protection: z.object({
    required_status_checks: z.object({
      enforcement_level: z.enum(['off', 'non_admins', 'everyone']),
      contexts: z.array(z.string().min(1)),
      checks: z
        .array(
          z.object({
            context: z.string().min(1),
            app_id: z.union([z.literal(-1), z.int().positive()]).nullish(),
          }),
        )
        .optional(),
    }),
  }),
});

export type StagingCIPolicy = readonly z.output<typeof requiredContext>[];

/** Use the existing GitHub CI polling interval for both PR and staging checks. */
export function waitForGitHubCI(signal: AbortSignal) {
  return setTimeout(5_000, undefined, { signal });
}

/** Read the applied check contexts so unrelated green checks cannot satisfy staging verification. */
export function stagingCheckRequirements(value: unknown) {
  const effective = rules.parse(value);
  if (effective.some(({ type }) => type === 'workflows'))
    throw new Error(
      'Required GitHub workflow rules must be resolved to configured status check contexts',
    );
  return effective.flatMap(({ type, parameters }) =>
    type === 'required_status_checks' ? statusRule.parse(parameters).required_status_checks : [],
  );
}

/** Observe both rulesets and classic branch protection before deciding that CI is optional. */
export async function observeStagingRequirements(
  read: (path: string) => Promise<unknown>,
  repository: string,
  target: string,
): Promise<StagingCIPolicy> {
  const prefix = `repos/${repository}`;
  const branch = encodeURIComponent(target);
  const [effective, readBranch] = await Promise.all([
    read(`${prefix}/rules/branches/${branch}`),
    read(`${prefix}/branches/${branch}`),
  ]);
  const classic = classicPolicy.parse(readBranch);
  if (classic.name !== target) throw new Error('GitHub returned a different branch CI policy');
  return combineStagingRequirements(
    stagingCheckRequirements(effective),
    classicRequirements(classic),
  );
}

/** Keep matching App identities and all required policy observations across attempts. */
export function combineStagingRequirements(...observations: StagingCIPolicy[]) {
  return [
    ...new Map(
      observations
        .flat()
        .map((check) => [JSON.stringify([check.context, check.integration_id ?? null]), check]),
    ).values(),
  ];
}

function classicRequirements({ protection }: z.output<typeof classicPolicy>) {
  const { enforcement_level, checks, contexts } = protection.required_status_checks;
  if (enforcement_level === 'off' && (contexts.length || checks?.length))
    throw new Error('Inconsistent classic branch CI policy');
  const apps = (checks ?? []).map(({ context, app_id }) => ({
    context,
    ...(app_id != null && app_id > 0 && { integration_id: app_id }),
  }));
  return apps.concat(
    contexts
      .filter((context) => !apps.some((app) => app.context === context))
      .map((context) => ({ context })),
  );
}

interface IntegratedCI {
  pinned: Pick<GitHubPullObservation, 'repository' | 'pr' | 'head'>;
  required: StagingCIPolicy;
  read(
    evidence: GitHubPullObservation,
    prior?: ProviderCISnapshot,
  ): Promise<ProviderCIRead & { failed?: ProviderCheck; pendingSuites: readonly number[] }>;
  fault(check: ProviderCheck, evidence: GitHubPullObservation): Promise<Error>;
  observe?: GitHubVerificationObserver;
  signal: AbortSignal;
}

/** Group GitHub staging CI operations with their same scoped provider transport. */
export function stagingChecks(
  repository: string,
  signal: AbortSignal,
  read: (path: string) => Promise<string>,
  check: IntegratedCI['read'],
  fault: IntegratedCI['fault'],
) {
  return {
    policy: (target: string) =>
      observeStagingRequirements(async (path) => JSON.parse(await read(path)), repository, target),
    verify: (
      pr: string,
      commit: string,
      required: StagingCIPolicy,
      observe?: GitHubVerificationObserver,
    ) =>
      verifyIntegratedCI({
        pinned: { repository, pr, head: commit },
        required,
        read: check,
        fault,
        observe,
        signal,
      }),
  };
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
  if (!required.length) return;
  let previous: ProviderCISnapshot = { checks: [], suites: [], inventory: 'monotonic' };
  let history: GitHubPullObservation['earlierChecks'];
  for (;;) {
    const evidence: GitHubPullObservation = { ...pinned, earlierChecks: history };
    const checks = await read(evidence, previous);
    const failure = checks.failed ?? checks.progress.failure;
    if (failure) throw await fault(failure, evidence);
    if (checksSatisfyPolicy(checks, required)) return observe?.(evidence, 'verified');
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

export function checksSatisfyPolicy(
  checks: Parameters<typeof successfulChecks>[0],
  policy?: StagingCIPolicy,
) {
  return (
    policy?.length === 0 ||
    (successfulChecks(checks) &&
      (policy?.every((item) => checks.checks.some(contextMatches(item))) ?? true))
  );
}

export function reviewOnlyChecks() {
  return {
    checks: [],
    observedChecks: [],
    suites: [],
    pendingSuites: [],
    failed: undefined,
    progress: { suites: new Set<number>(), intermediate: [] },
  };
}

function contextMatches(item: z.output<typeof requiredContext>) {
  return (check: ProviderCheck) =>
    (check.name ?? check.context) === item.context &&
    (!item.integration_id || check.appId === item.integration_id);
}
