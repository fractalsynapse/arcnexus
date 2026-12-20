import { createElement as h, type ReactNode } from 'react';
import type { ProposalDraftState } from './proposal-draft.js';
import { ReviewActions } from './review-actions.js';
import { ReviewFeedback } from './review-feedback.js';
import { useGateSubmission } from './use-gate-submission.js';

type Action = 'decline' | 'revise' | 'approve';

export interface ProposalDecisionOptions {
  send(answer: string): Promise<void>;
  answer(action: Action): object;
  approveLabel: string;
  help: string;
  approveDisabled?: boolean;
  validation?: ReactNode;
  selection?(pending: boolean): ReactNode;
}

/** Give active and retained proposals the same content surface and decision controls. */
export function ProposalReview({
  draft,
  decision,
  children,
}: {
  draft?: ProposalDraftState;
  decision?: ProposalDecisionOptions;
  children: ReactNode;
}) {
  return h(
    'section',
    { className: 'arc-proposal-review' },
    children,
    draft && decision && h(ProposalDecision, { draft, decision }),
  );
}

const failedReview = 'The review could not be submitted.';

function ProposalDecision({
  draft,
  decision,
}: {
  draft: ProposalDraftState;
  decision: ProposalDecisionOptions;
}) {
  const { pending, error, submit } = useGateSubmission(
    draft.identity,
    decision.send,
    draft.clear,
    failedReview,
  );
  return h(
    'div',
    { className: 'arc-proposal-decision' },
    h(ReviewFeedback, { value: draft.feedback, disabled: pending, change: draft.setFeedback }),
    h('small', null, decision.help),
    decision.selection?.(pending),
    decision.validation,
    decisionActions(draft, decision, pending, submit),
    error && h('p', { role: 'alert' }, error),
  );
}

function decisionActions(
  draft: ProposalDraftState,
  decision: ProposalDecisionOptions,
  pending: boolean,
  submit: (answer: string) => void,
) {
  const revised = Boolean(draft.feedback.trim() || draft.edits.size);
  const choose = (action: Action) => () => submit(JSON.stringify(decision.answer(action)));
  return h(ReviewActions, {
    pending,
    decline: { label: 'Decline', onClick: choose('decline') },
    revise: {
      label: 'Request changes',
      onClick: choose('revise'),
      disabled: !revised || !!decision.validation,
    },
    approve: {
      label: decision.approveLabel,
      onClick: choose('approve'),
      disabled: revised || decision.approveDisabled,
    },
  });
}
