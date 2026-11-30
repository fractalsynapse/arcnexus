import { createElement as h } from 'react';
import { ObjectiveReviewForm } from '../../../../packages/ui/src/index.js';
import {
  objectiveReviewLabel,
  readObjectiveDecision,
} from '../../../../packages/planner/src/objective-review.js';
import type { RunReviewAdapter } from './run-review.js';

export const planReview: RunReviewAdapter = (review) => {
  if ('kind' in review) return;
  return {
    label: 'Objective review',
    action: (identity) => ({
      label: objectiveReviewLabel,
      customReview: {
        title: objectiveReviewLabel,
        expandable: false,
        content: (send) => h(ObjectiveReviewForm, { review, identity, send }),
      },
    }),
    describe(answer) {
      const choice = readObjectiveDecision(answer, review);
      if (choice.action === 'approve') {
        const titles = review.drafts
          .filter(({ id }) => choice.selected.includes(id))
          .map(({ title }) => title);
        return (review.readOnly ? 'Selected ' : 'Approved ') + titles.join(', ');
      }
      if (choice.action === 'revise') return choice.feedback ?? 'Submitted revised wording';
      return 'Declined';
    },
  };
};
