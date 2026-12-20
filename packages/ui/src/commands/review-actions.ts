import { createElement as h } from 'react';
import { Button } from '../controls/button.js';

type ReviewAction = { label: string; onClick(): void; disabled?: boolean };

interface ReviewActionsProps {
  pending: boolean;
  decline: ReviewAction;
  revise: ReviewAction;
  approve: ReviewAction;
}

/** Keep approval at the end of each review's visual and keyboard order. */
export function ReviewActions({ pending, decline, revise, approve }: ReviewActionsProps) {
  return h(
    'div',
    {
      className: 'arc-command-actions arc-review-actions',
      role: 'group',
      'aria-label': 'Review actions',
    },
    [decline, revise, approve].map(({ label, onClick, disabled }) =>
      h(Button, { key: label, onClick, disabled: pending || disabled }, label),
    ),
  );
}
