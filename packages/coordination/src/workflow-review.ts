import { z } from 'zod';
import { architectureReview, architectureReviewLabel } from '../../architecture/src/review.js';
import {
  objectiveReview,
  objectiveReviewLabel,
  objectiveReviewReady,
} from '../../planner/src/objective-review.js';

/** A durable review can retain a reference or the existing objective drafts. */
export const workflowReview = z.union([architectureReview, objectiveReview]);
export type WorkflowReview = z.output<typeof workflowReview>;

export function reviewLabel(review: WorkflowReview) {
  return 'kind' in review ? architectureReviewLabel : objectiveReviewLabel;
}

export function reviewNotice(review: WorkflowReview) {
  return 'kind' in review ? architectureReviewLabel : objectiveReviewReady;
}
