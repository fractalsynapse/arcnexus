import { createElement as h } from 'react';
import {
  architectureReviewLabel,
  type ArchitectureReview,
} from '../../../../packages/architecture/src/review.js';
import { DialogButton } from '../../../../packages/ui/src/index.js';
import { ArchitectureReviewContent } from './architecture-review-content.js';

/** Reopen a retained proposal with the same viewport controls as active review. */
export function ArchitectureProposalDialog({ review }: { review: ArchitectureReview }) {
  return h(DialogButton, {
    label: 'View architecture proposal',
    title: architectureReviewLabel,
    expandable: true,
    children: h(ArchitectureReviewContent, { review, identity: review.id }),
  });
}
