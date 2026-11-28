import { createElement as h, type ChangeEvent } from 'react';

/** Collect feedback in the same control for both proposal types. */
export function ReviewFeedback({
  value,
  disabled,
  change,
}: {
  value: string;
  disabled: boolean;
  change(value: string): void;
}) {
  return h(
    'label',
    { className: 'arc-review-feedback' },
    'Feedback for a revised proposal',
    h('textarea', {
      value,
      disabled,
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => change(event.currentTarget.value),
    }),
  );
}
