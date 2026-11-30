import { createElement as h } from 'react';
import {
  architectureReviewLabel,
  describeArchitectureDecision,
  readArchitectureDecision,
} from '../../../../packages/architecture/src/review.js';
import { ArchitectureReviewContent } from './architecture-review-content.js';
import { ArchitectureProposalDialog } from './architecture-proposal-dialog.js';
import type { RunReviewAdapter } from './run-review.js';

export const architectReview: RunReviewAdapter = (review) => {
  if (!('kind' in review)) return;
  return {
    label: 'Architecture review',
    describe: (answer) => describeArchitectureDecision(readArchitectureDecision(answer, review)),
    receipt: h(ArchitectureProposalDialog, { review }),
    action: (identity) => ({
      label: architectureReviewLabel,
      customReview: {
        title: architectureReviewLabel,
        content: (send) => h(ArchitectureReviewContent, { review, identity, send }),
      },
    }),
  };
};
