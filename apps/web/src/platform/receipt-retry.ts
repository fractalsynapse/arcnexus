import { createElement as h } from 'react';
import { Button, useCommandAction } from '../../../../packages/ui/src/index.js';
import { useExecution } from './execution-scope.js';

/** Offer only the gateway-authorized continuation of the selected receipt. */
export function ReceiptRetry() {
  const { receipt, exact } = useExecution();
  const { pending, error, perform } = useCommandAction();
  if (receipt?.state !== 'finished' || !receipt.retryable || !exact) return null;
  return h(
    'div',
    null,
    h(
      Button,
      {
        disabled: pending,
        onClick: () =>
          void perform(() => exact.retry(receipt.version), 'Unable to retry this run.'),
      },
      pending ? 'Retrying…' : 'Retry',
    ),
    error && h('p', { role: 'alert' }, error),
  );
}
