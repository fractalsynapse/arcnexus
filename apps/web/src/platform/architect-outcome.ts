import { createElement as h } from 'react';
import type { ArchitectureReviewDecision } from '../../../../packages/architecture/src/review.js';
import type { ExecutionOutcomeProps } from './execution-display.js';
import { ExecutionOutcome, type RecordedOutcome } from './execution-outcome.js';

interface ArchitectResult extends RecordedOutcome {
  execution?: string;
  decision?: ArchitectureReviewDecision;
}

/** Show the decision, delivery links and available actions for the selected Architect run. */
export function ArchitectOutcome({ value, remote }: ExecutionOutcomeProps<ArchitectResult>) {
  return h(ExecutionOutcome, {
    value,
    remote,
    planned:
      value.decision?.action === 'decline'
        ? 'Architecture proposal declined'
        : 'No architecture changes proposed',
  });
}
