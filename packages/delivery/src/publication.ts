import { StagingIntegrationUnavailable, type Journal } from '../../coordination/src/index.js';
import type { GitHub, StagingCIPolicy } from '../../collaboration/src/index.js';

import {
  StagingEffect,
  PublicationHold,
  StagingBaseMoved,
  type GuardedProvider,
} from './staging-integration.js';
import type { VerificationIdentity } from '../../verification/src/index.js';

export interface Publication {
  verification?: VerificationIdentity;
  target: string;
  contributor?: { pr: string; issue: string };
  branch: string;
  head: string;
  issue: string;
  candidate: string;
  parent: string;
}

interface PublicationActions {
  provider: Pick<GitHub, 'publication' | 'remoteHead' | 'push' | 'pull' | 'verify' | 'merge'> &
    GuardedProvider &
    Partial<Pick<GitHub, 'boundPublication' | 'contributorPullRequest'>>;
  withLease?: Journal['withStagingIntegration'];
  protectedMerge?: GuardedProvider['mergeExact'];
  externalCI?: StagingCIPolicy;
  worktree: string;
  goal: string;
  title?: string;
  validateLocal(): void;
  record(event: Record<string, unknown>): void;
}

/** Inspect the provider before each uncertain effect and keep one path for first runs and retries. */
export async function publish(publication: Publication, actions: PublicationActions) {
  const { provider, record, withLease, protectedMerge } = actions;
  if (publication.contributor && (!withLease || !protectedMerge))
    throw new PublicationHold('Contributor publication requires the protected staging publisher');
  const { branch, target, head, issue, candidate } = publication;
  const observed = await observePull(publication, actions);
  if (observed) {
    if (observed.state === 'merged' && observed.commit) {
      await verifyPublication(publication, actions, observed.url, 'MERGED');
      if (actions.withLease) return guarded(publication, actions, observed.url, true);
      await provider.confirm(observed.commit, candidate, target);
      return { pr: observed.url, commit: observed.commit };
    }
    if (observed.state !== 'open')
      throw new Error(`Retained pull request cannot be resumed: ${observed.url}`);
    if ((await provider.remoteHead(branch)) !== head)
      throw new Error(`Remote publication branch changed: ${branch}`);
  }
  const pr = observed?.url ?? (await open(publication, actions));
  await confirmWaitingBasis(publication, actions, pr);
  await verifyPublication(publication, actions, pr, 'OPEN');
  if (actions.withLease) return guarded(publication, actions, pr, false);
  await currentBase(publication, actions);
  record({ publicationAction: 'merge', pr, head });
  const commit = await provider.merge(pr, head, issue);
  await provider.confirm(commit, candidate, target);
  return { pr, commit };
}

/** Discard an already stale candidate before waiting on its old provider checks. */
async function confirmWaitingBasis(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
) {
  if (
    !actions.withLease ||
    (await actions.provider.remoteHead(publication.target)) === publication.parent
  )
    return;
  await actions.withLease(async (lease) => {
    if (lease.pending)
      throw new StagingIntegrationUnavailable(
        `Reconcile the unresolved staging merge at ${pr} before retrying`,
      );
    await currentBase(publication, actions);
  });
}

function guarded(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
  merged: boolean,
) {
  const { head, parent } = publication;
  const effect = new StagingEffect(
    publication,
    actions.provider,
    pr,
    () => observePull(publication, actions),
    () => currentBase(publication, actions),
    () => actions.record({ publicationAction: 'merge', pr, head, parent }),
    actions.protectedMerge,
  );
  return actions.withLease!((lease) => effect.integrate(lease, merged));
}

/** Verify that each observed PR still corresponds to its retained candidate. */
async function observePull(
  publication: Publication,
  { provider, record, withLease }: PublicationActions,
) {
  const { branch, head, target } = publication;
  const pull = await observePublication(publication, provider);
  record({ publicationObserved: { branch, pull: pull ?? null } });
  if (pull && (pull.head !== head || pull.target !== target)) {
    const message = `GitHub publication does not match the retained candidate: ${pull.url}`;
    throw withLease ? new PublicationHold(message) : new Error(message);
  }
  return pull;
}

/** Resolve the originally bound contributor PR directly and reconfirm its open issue association. */
export async function observePublication(
  { contributor, branch, target }: Publication,
  provider: Pick<
    PublicationActions['provider'],
    'publication' | 'boundPublication' | 'contributorPullRequest'
  >,
) {
  if (!contributor) return provider.publication(branch);
  const pull = await provider.boundPublication?.(contributor.pr, branch);
  if (!pull || pull.url !== contributor.pr)
    throw new PublicationHold(
      'Cannot confirm the exact contributor pull request: ' + contributor.pr,
    );
  if (pull.state === 'open')
    await reconfirmContributor(provider, contributor, { branch, target, head: pull.head });
  return pull;
}

/** Observe the linked issue against the same live branch identity before publishing. */
async function reconfirmContributor(
  provider: Pick<PublicationActions['provider'], 'contributorPullRequest'>,
  contributor: NonNullable<Publication['contributor']>,
  { branch, target, head }: Pick<Publication, 'branch' | 'target' | 'head'>,
) {
  const number = contributor.pr.split('/').at(-1)!;
  const request = await provider.contributorPullRequest?.(number, target);
  if (
    !request ||
    request.pr !== contributor.pr ||
    request.head !== head ||
    request.issue !== contributor.issue ||
    request.branch !== branch
  )
    throw new PublicationHold(
      'The contributor pull request, head, branch or issue changed: ' + contributor.pr,
    );
}

/** Retain the head-pinned provider evidence before attempting or confirming integration. */
function verifyPublication(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
  state: 'OPEN' | 'MERGED',
) {
  const { head, target, branch } = publication;
  const { provider, record } = actions;
  return provider.verify(
    pr,
    head,
    target,
    state,
    branch,
    (observation, result) =>
      record(
        result === 'pending'
          ? { publicationVerificationPending: observation }
          : { publicationVerification: observation },
      ),
    actions.withLease && state === 'OPEN'
      ? () => confirmWaitingBasis(publication, actions, pr)
      : undefined,
    actions.externalCI,
  );
}

/** Open one PR after observing the exact issue branch and checking the retained base. */
async function open(publication: Publication, actions: PublicationActions) {
  const { provider, goal, worktree, record } = actions;
  const { branch, target, head, issue } = publication;
  const remote = await provider.remoteHead(branch);
  record({ publicationObserved: { branch, head: remote ?? null } });
  if (remote && remote !== head) throw new Error(`Remote publication branch changed: ${branch}`);
  if (!actions.withLease) await currentBase(publication, actions);
  if (!remote) {
    actions.validateLocal();
    record({ publicationAction: 'push', branch, head });
    await provider.push(worktree, branch, head);
  }
  record({ publicationAction: 'open', branch, head });
  return provider.pull(
    target,
    branch,
    `chore: ${(actions.title ?? goal).trim().split('\n')[0]!} (#${issue})`,
    `Part of #${issue}.\n\nVerified candidate: ${head}\n\n${goal}`,
  );
}

/** Require the reviewed parent before creating or merging an unmerged publication. */
async function currentBase(
  { target, parent }: Publication,
  { provider, withLease }: PublicationActions,
) {
  const observed = await provider.remoteHead(target);
  if (observed === parent) return;
  if (withLease) {
    if (observed) throw new StagingBaseMoved(target, parent, observed);
    throw new PublicationHold(`Observe the exact staging head before integration: ${target}`);
  }
  throw new Error(`The reviewed staging base moved: ${target}`);
}
