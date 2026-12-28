import { retainProviderFailure, retainStagingChange } from './check-failure.js';
import { releaseReviewUpdates, taskRepository, type HostTask } from '../../execution/src/index.js';
import {
  collaborationRecordText,
  GitHubCheckFailure,
  GitHubPullReadFailure,
  GitHubReviewRejection,
  type GitHubPullObservation,
  type RenderedRecord,
} from '../../collaboration/src/index.js';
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

type ReviewOperations = ReviewRead & Pick<ChangeReview, 'pull' | 'workComment'>;

export type ReviewCheckResult = 'pending' | 'verified' | 'failed' | 'unavailable';

interface PublicationActions {
  repository: Pick<WorkRefs, 'remoteHead' | 'push'>;
  review: ReviewOperations;
  checks: Pick<ChecksProvider, 'verifyCandidate'>;
  withLease?: Journal['withStagingIntegration'];
  externalCI?: StagingCIPolicy;
  correctiveReview?: { opening: boolean; url?: string };
  worktree: string;
  describe(): { title: string; record: RenderedRecord<'review'>; written?: boolean };
  update?(record: RenderedRecord<'review'>): RenderedRecord<'comment'>;
  retainReviewChecks?(
    url: string,
    observation: GitHubPullObservation,
    result: ReviewCheckResult,
  ): void;
  flushReviewUpdates?(url: string): Promise<void>;
  written?(record: RenderedRecord): void;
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
  if (observed) await refreshDescription(actions, observed.url);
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
async function verifyPublication(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
) {
  const { head, target, branch } = publication;
  try {
    await actions.checks.verifyCandidate(
      pr,
      head,
      target,
      'OPEN',
      branch,
      (observation, result) => observeReviewChecks(actions, pr, observation, result),
      actions.withLease || actions.flushReviewUpdates
        ? () => flushAndCheckBasis(publication, actions, pr)
        : undefined,
      actions.externalCI,
    );
  } catch (error) {
    retainUnsuccessfulReviewChecks(actions, pr, error);
    throw error;
  } finally {
    await flushReviewChecks(actions, pr);
  }
}

/** Preserve the complete pinned check snapshot and stage its human-readable update. */
function observeReviewChecks(
  actions: PublicationActions,
  pr: string,
  observation: GitHubPullObservation,
  result: 'pending' | 'verified',
) {
  const key = result === 'pending' ? 'publicationVerificationPending' : 'publicationVerification';
  actions.record({ [key]: observation });
  actions.retainReviewChecks?.(pr, observation, result);
}

/** Preserve actual negative or unavailable provider facts without changing its failure outcome. */
function retainUnsuccessfulReviewChecks(actions: PublicationActions, pr: string, error: unknown) {
  if (error instanceof GitHubPullReadFailure)
    actions.retainReviewChecks?.(pr, error.observation, 'unavailable');
  if (
    (error instanceof GitHubCheckFailure || error instanceof GitHubReviewRejection) &&
    error.observation
  )
    actions.retainReviewChecks?.(pr, error.observation, 'failed');
}

/** Refresh changed facts while the check provider is waiting on its existing poll boundary. */
async function flushAndCheckBasis(
  publication: Publication,
  actions: PublicationActions,
  pr: string,
) {
  await flushReviewChecks(actions, pr);
  await confirmWaitingBasis(publication, actions, pr);
}

/** The retained documentation can be reconciled independently of provider acceptance. */
async function flushReviewChecks(actions: PublicationActions, pr: string) {
  await actions.flushReviewUpdates?.(pr).catch(() => {});
}

/** Open one PR after observing the exact issue branch and checking the retained base. */
async function open(publication: Publication, actions: PublicationActions) {
  const { worktree, record } = actions;
  const repository = actions.repository;
  const { branch, head, target } = publication;
  const remote = await repository.remoteHead(branch);
  record({ publicationObserved: { branch, head: remote ?? null } });
  if (remote && remote !== head) throw new Error(`Remote publication branch changed: ${branch}`);
  if (!remote) {
    actions.validateLocal();
    record({ publicationAction: 'push', branch, head });
    await repository.push(worktree, branch, head);
  }
  const description = actions.describe();
  record({ publicationAction: 'open', branch, head });
  if (publication.correction) record({ correctiveReviewOpening: publication.correction.failure });
  const url = await actions.review.pull(
    target,
    branch,
    description.title,
    collaborationRecordText(description.record),
  );
  actions.written?.(description.record);
  return url;
}

/** Refresh the same review without replacing prose supplied by a contributor. */
async function refreshDescription(actions: PublicationActions, url: string) {
  if (!actions.review.workComment || !actions.update) return;
  const description = actions.describe();
  if (description.written) return;
  const update = actions.update(description.record);
  await actions.review.workComment(url, update, description.record);
  actions.written?.(update);
  actions.written?.(description.record);
}

/** Require the reviewed parent before creating or verifying an unmerged publication. */
async function currentBase(
  { target, parent }: Publication,
  actions: Pick<PublicationActions, 'repository'>,
) {
  const observed = await actions.repository.remoteHead(target);
  if (observed === parent) return;
  if (observed) throw new StagingBaseMoved(target, parent, observed);
  throw new PublicationHold(`Observe the exact staging head before integration: ${target}`);
}

/** Use the same staging refresh path before a reviewed replacement push as during CI. */
export async function publishReplacement(
  task: HostTask,
  publication: Publication,
  signal: AbortSignal,
) {
  try {
    await releaseReviewUpdates(task, publication.head, signal, () =>
      currentBase(publication, { repository: taskRepository(task, signal) }),
    );
  } catch (error) {
    if (error instanceof StagingBaseMoved) throw retainStagingChange(task, publication, error);
    retainProviderFailure(task, publication, error);
    throw new PublicationHold(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
}
