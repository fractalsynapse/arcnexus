import { createElement as h } from 'react';
import {
  DialogButton,
  MarkdownView,
  ObjectiveDraftDetails,
  ObjectiveReviewSummary,
  ProposalReview,
} from '../../../../packages/ui/src/index.js';
import type {
  ObjectiveDraft,
  RecommendationAssessment,
} from '../../../../packages/planner/src/objective-review.js';

/** Keep selected wording and source evidence accessible after Plan finishes. */
export function RecommendedObjectives({
  value,
  showSummary,
}: {
  value: RecommendationAssessment;
  showSummary?: boolean;
}) {
  return h(
    'section',
    { className: 'arc-platform-stack' },
    showSummary && h(ObjectiveReviewSummary, value),
    value.selected.length > 0 &&
      h(
        'ul',
        { className: 'arc-report-list' },
        value.selected.map((draft) => h('li', { key: draft.id }, h(ObjectiveDocument, { draft }))),
      ),
  );
}

function ObjectiveDocument({ draft }: { draft: ObjectiveDraft }) {
  return h(DialogButton, {
    label: draft.title,
    title: 'Objective draft',
    expandable: true,
    children: h(ProposalReview, {
      children: [
        h(
          'section',
          { key: 'wording', 'aria-label': 'Objective wording' },
          h(MarkdownView, { content: draft.content }),
        ),
        h(ObjectiveDraftDetails, { key: 'details', draft }),
      ],
    }),
  });
}
