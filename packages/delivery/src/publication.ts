import {
  StagingIntegrationUnavailable,
  type Journal,
  type StagingCorrectionBasis,
} from '../../coordination/src/index.js';
import type {
  ChangeReview,
  ChecksProvider,
  WorkRefs,
  StagingCIPolicy,
} from '../../collaboration/src/index.js';

import {
  PublicationHold,
  StagingBaseMoved,
  StagingProviderUnavailable,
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
  correction?: StagingCorrectionBasis;
  correctionReview?: string;
}

type ReviewRead = Pick<ChangeReview, 'publication'> &
  Partial<Pick<ChangeReview, 'boundPublication' | 'contributorPullRequest'>>;

type ReviewOperations = ReviewRead & Pick<ChangeReview, 'pull'>;

interface PublicationActions {
  repository: Pick<WorkRefs, 'remoteHead' | 'push'>;
  review: ReviewOperations;
  checks: Pick<ChecksProvider, 'verifyCandidate'>;
  withLease?: Journal['withStagingIntegration'];
  externalCI?: StagingCIPolicy;
  correctiveReview?: { opening: boolean; url?: string };
  worktree: string;
  goal: string;
  title?: string;
  validateLocal(): void;
  record(event: Record<string, unknown>): void;
}

/** Prepare and verify the collaboration record for an independent conditional Git effect. */
export async function prepareReview(publication: Publication, actions: PublicationActions) {
  const repository = actions.repository;
  const observed = await observePull(publication, actions);
  if (observed && observed.state !== 'open')
    throw new PublicationHold('The retained review must still be open: ' + observed.url);
  if (observed && (await repository.remoteHead(publication.branch)) !== publication.head)
    throw new PublicationHold('The reviewed source branch changed: ' + publication.branch);
  await currentBase(publication, actions);
  const review = observed?.url ?? (await openReview(publication, actions));
  await verifyPublication(publication, actions, review);
  await confirmWaitingBasis(publication, actions, review);
  return review;
}

/** Discard an already stale candidate before waiting on its old provider checks. */
async function confirmWaitingBasis(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
) {
  if (
    !actions.withLease ||
    (await actions.repository.remoteHead(publication.target)) === publication.parent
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

/** Verify that each observed PR still corresponds to its retained candidate. */
async function observePull(
  publication: Publication,
  { record, withLease, review, correctiveReview }: PublicationActions,
) {
  const { branch, head, target } = publication;
  const pull = await observePublication(publication, review, correctiveReview?.url);
  record({ publicationObserved: { branch, pull: pull ?? null } });
  if (
    !publication.contributor &&
    pull &&
    pull.state !== 'open' &&
    pull.url === publication.correctionReview &&
    !correctiveReview?.url
  )
    return;
  if (pull && (pull.head !== head || pull.target !== target)) {
    const message = `The review does not match the retained candidate: ${pull.url}`;
    throw withLease ? new PublicationHold(message) : new Error(message);
  }
  return pull;
}

/** Resolve the originally bound contributor PR directly and reconfirm its open issue association. */
export async function observePublication(
  { contributor, branch, target, correctionReview }: Publication,
  provider: ReviewRead,
  retainedReview?: string,
) {
  if (!contributor) {
    const url = retainedReview ?? correctionReview;
    if (!url) return provider.publication(branch);
    const observed = await provider.boundPublication?.(url, branch);
    if (!observed || observed.url !== url || observed.target !== target)
      throw new PublicationHold('Cannot confirm the exact staged corrective review: ' + url);
    return observed;
  }
  const pull = await provider.boundPublication?.(contributor.pr, branch);
  if (!pull || pull.url !== contributor.pr)
    throw new PublicationHold(
      'Cannot confirm the exact contributor pull request: ' + contributor.pr,
    );
  if (pull.state === 'open')
    await reconfirmContributor(provider, contributor, { branch, target, head: pull.head });
  return pull;
}

/** Open at most one replacement when the original review can no longer carry the correction. */
async function openReview(publication: Publication, actions: PublicationActions) {
  const { correction, correctionReview, contributor } = publication;
  if (contributor)
    throw new PublicationHold('The bound contributor review is unavailable: ' + contributor.pr);
  if (!correction || !correctionReview) return open(publication, actions);
  if (actions.correctiveReview?.opening)
    throw new StagingProviderUnavailable(
      'Reconcile the corrective review linked to ' + correctionReview,
    );
  const url = await open(publication, actions).catch((cause: unknown) => {
    throw new StagingProviderUnavailable(
      'Reconcile the corrective review linked to ' + correctionReview,
      { cause },
    );
  });
  actions.record({ correctiveReviewOpened: { failure: correction.failure, url } });
  return url;
}

/** Observe the linked issue against the same live branch identity before publishing. */
async function reconfirmContributor(
  provider: Pick<ReviewRead, 'contributorPullRequest'>,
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
function verifyPublication(publication: Publication, actions: PublicationActions, pr: string) {
  const { head, target, branch } = publication;
  const { checks, record } = actions;
  return checks.verifyCandidate(
    pr,
    head,
    target,
    'OPEN',
    branch,
    (observation, result) =>
      record(
        result === 'pending'
          ? { publicationVerificationPending: observation }
          : { publicationVerification: observation },
      ),
    actions.withLease ? () => confirmWaitingBasis(publication, actions, pr) : undefined,
    actions.externalCI,
  );
}

/** Open one PR after observing the exact issue branch and checking the retained base. */
async function open(publication: Publication, actions: PublicationActions) {
  const { goal, worktree, record, review } = actions;
  const repository = actions.repository;
  const { branch, target, head, issue } = publication;
  const remote = await repository.remoteHead(branch);
  record({ publicationObserved: { branch, head: remote ?? null } });
  if (remote && remote !== head) throw new Error(`Remote publication branch changed: ${branch}`);
  if (!remote) {
    actions.validateLocal();
    record({ publicationAction: 'push', branch, head });
    await repository.push(worktree, branch, head);
  }
  record({ publicationAction: 'open', branch, head });
  if (publication.correction) record({ correctiveReviewOpening: publication.correction.failure });
  const original = publication.correctionReview
    ? `\nCorrects checks on the staging landing from ${publication.correctionReview}.\n`
    : '';
  return review.pull(
    target,
    branch,
    `chore: ${(actions.title ?? goal).trim().split('\n')[0]!} (#${issue})`,
    `Part of #${issue}.\n${original}\nVerified candidate: ${head}\n\n${goal}`,
  );
}

/** Require the reviewed parent before creating or verifying an unmerged publication. */
async function currentBase({ target, parent }: Publication, actions: PublicationActions) {
  const observed = await actions.repository.remoteHead(target);
  if (observed === parent) return;
  if (observed) throw new StagingBaseMoved(target, parent, observed);
  throw new PublicationHold(`Observe the exact staging head before integration: ${target}`);
}
