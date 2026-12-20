import { createElement as h, Fragment } from 'react';
import type {
  ObjectiveDecision,
  ObjectiveDraft,
  ObjectiveReview,
} from '../../../planner/src/objective-review.js';
import { objectiveReviewReady } from '../../../planner/src/objective-review.js';
import { FileContentView } from '../content/file-content-view.js';
import {
  ObjectiveDraftDetails,
  ObjectiveReviewSummary,
} from '../content/objective-draft-details.js';
import { MarkdownFileEditor } from '../content/markdown-file-editor.js';
import { SourceCitations } from '../content/source-citations.js';
import { DiffView } from '../content/diff-view.js';
import { CheckboxField } from '../controls/checkbox-field.js';
import { Tabs } from '../controls/tabs.js';
import { ProposalReview } from './proposal-review.js';
import { useProposalDraft, type ProposalDraftState } from './proposal-draft.js';

interface ReviewProps {
  review: ObjectiveReview;
  identity?: string;
  send(answer: string): Promise<void>;
}

export function ObjectiveReviewForm({ review, identity = review.id, send }: ReviewProps) {
  const draft = useProposalDraft(
    identity,
    review.drafts.map(({ id }) => id),
  );
  const single = review.drafts.length === 1;
  return h(ProposalReview, {
    draft,
    decision: {
      send,
      answer: (action) => objectiveDecision(action, draft),
      approveLabel: single ? 'Approve draft' : 'Approve selected',
      approveDisabled: !draft.selected.length,
      help: 'Approving continues this run into goal refinement.',
      selection: single ? undefined : (pending) => h(DraftSelections, { review, draft, pending }),
    },
    children: h(
      Fragment,
      null,
      h('p', null, objectiveReviewReady + '.'),
      review.sourceChanges && h(ChangedSources, { sources: review.sourceChanges }),
      h(ReviewDrafts, { review, draft }),
      h(ObjectiveReviewSummary, review),
    ),
  });
}

function objectiveDecision(
  action: ObjectiveDecision['action'],
  draft: ProposalDraftState,
): ObjectiveDecision {
  if (action === 'approve') return { action, selected: [...draft.selected] };
  if (action === 'revise')
    return {
      action,
      edits: Object.fromEntries(draft.edits),
      feedback: draft.feedback.trim() ? draft.feedback : undefined,
    };
  return { action };
}

function ReviewDrafts({ review, draft }: { review: ObjectiveReview; draft: ProposalDraftState }) {
  const drafts = review.drafts;
  if (drafts.length === 1) return h(DraftReview, { objective: drafts[0]!, draft });
  return h(Tabs, {
    label: 'Objective drafts',
    divided: true,
    sections: drafts.map((objective) => ({
      id: objective.id,
      title: objective.title,
      content: h(DraftReview, { objective, draft }),
    })),
  });
}

function DraftSelections({
  review,
  draft,
  pending,
}: {
  review: ObjectiveReview;
  draft: ProposalDraftState;
  pending: boolean;
}) {
  return h(
    'fieldset',
    { className: 'arc-review-selections' },
    h('legend', null, 'Drafts to approve'),
    h('small', null, `${draft.selected.length} of ${review.drafts.length} selected`),
    h(
      'div',
      { className: 'arc-review-selection-list' },
      review.drafts.map(({ id, title }) =>
        h(CheckboxField, {
          key: id,
          label: title,
          checked: draft.selected.includes(id),
          disabled: pending,
          onChange: (checked) => draft.select(id, checked),
        }),
      ),
    ),
  );
}

type DraftProps = { objective: ObjectiveDraft; draft: ProposalDraftState };

function DraftReview(props: DraftProps) {
  return h(
    'section',
    { className: 'arc-review-draft' },
    h(DraftWording, props),
    h(ObjectiveDraftDetails, { draft: props.objective }),
  );
}

function DraftWording({ objective, draft }: DraftProps) {
  const content = draft.edits.get(objective.id) ?? objective.content;
  const diff =
    objective.before !== null &&
    h(DiffView, { file: { path: objective.path, before: objective.before, after: content } });
  return h(Tabs, {
    label: 'Objective wording',
    divided: true,
    sections: [
      {
        title: 'Proposed objective',
        content: h(
          'section',
          { 'aria-label': 'Proposed objective' },
          h(FileContentView, { path: objective.path, content, format: 'markdown' }),
        ),
      },
      ...(diff ? [{ title: 'Changes', content: diff }] : []),
      {
        title: 'Edit wording',
        content: h(MarkdownFileEditor, {
          content,
          write: (text) => draft.edit(objective.id, text, objective.content),
        }),
      },
    ],
  });
}

function ChangedSources({ sources }: { sources: NonNullable<ObjectiveReview['sourceChanges']> }) {
  return h(
    'section',
    { className: 'arc-review-source-change' },
    h('h3', null, 'Previously cited evidence changed'),
    h(SourceCitations, { sources }),
  );
}
