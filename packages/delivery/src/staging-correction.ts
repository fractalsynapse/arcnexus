import type { HostTask } from '../../execution/src/index.js';
import { readGit } from '../../foundation/src/index.js';
import { StagingCheckFailure } from './landed-failure.js';
import type { Publication } from './publication.js';
import { StagingProviderUnavailable } from './staging-integration.js';

/** Only a corrective plan recorded after the current landing failed grants a correction link. */
export function stagedCorrection(task: HostTask) {
  const failure = retainedCorrection(task);
  if (!failure) return;
  const { root, revision: base } = task.config.capture.source;
  try {
    if (readGit(root, 'merge-base', failure.commit, base).trim() !== failure.commit)
      throw new Error('The reviewed corrective base does not contain the failed staging landing');
  } catch (cause) {
    throw new StagingProviderUnavailable(
      'Verify the corrective base contains the held staging landing',
      { cause },
    );
  }
  return {
    correction: { failure: failure.identity, landing: failure.commit, base },
    correctionReview: failure.review,
  };
}

/** Distinguish an accepted repair awaiting its candidate from a landing that needs Direction. */
export function retainedCorrection(task: HostTask) {
  const events = task.observations<{
    stagingCheckFailure?: {
      landing: StagingCheckFailure['landing'];
      checks: StagingCheckFailure['checks'];
      evidence: StagingCheckFailure['evidence'];
    };
    stagingCorrection?: { failure: string };
  }>();
  const index = events.findLastIndex(({ stagingCheckFailure }) => stagingCheckFailure);
  const failed = events[index]?.stagingCheckFailure;
  if (!failed || failed.landing.receipt !== task.journal.stagingReceipt) return;
  const failure = new StagingCheckFailure(failed.landing, failed.checks, failed.evidence);
  const correction = events
    .slice(index + 1)
    .findLast(({ stagingCorrection }) => stagingCorrection)?.stagingCorrection;
  return correction?.failure === failure.identity ? failure : undefined;
}

/** Recover the exact replacement review without rediscovering closed history by branch. */
export function correctiveReview(task: HostTask, publication: Publication) {
  const failure = publication.correction?.failure;
  if (!failure || publication.contributor) return;
  const observations = task.observations<{
    correctiveReviewOpening?: string;
    correctiveReviewOpened?: { failure: string; url: string };
  }>();
  return {
    opening: observations.some((event) => event.correctiveReviewOpening === failure),
    url: observations.findLast(
      ({ correctiveReviewOpened }) => correctiveReviewOpened?.failure === failure,
    )?.correctiveReviewOpened?.url,
  };
}
