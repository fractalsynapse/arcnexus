import { createElement as h } from 'react';
import { MarkdownView } from '../../../../packages/ui/src/index.js';
import {
  describeArchitectureDecision,
  type ArchitectureReview,
  type ArchitectureReviewDecision,
} from '../../../../packages/architecture/src/review.js';
import { ArchitectureProposalDialog } from './architecture-proposal-dialog.js';
import type { ExecutionOutcomeProps } from './execution-display.js';
import { ExecutionOutcome, type RecordedOutcome } from './execution-outcome.js';
import { ArchitectResume } from './architect-resume.js';

interface ArchitectResult extends RecordedOutcome {
  execution?: string;
  proposal?: ArchitectureReview;
  decision?: ArchitectureReviewDecision;
}

/** Show the decision, delivery links and available actions for the selected Architect run. */
export function ArchitectOutcome({ value, remote }: ExecutionOutcomeProps<ArchitectResult>) {
  const { active, outcome, proposal, decision } = value;
  const kind = outcome?.kind;
  return h(
    ExecutionOutcome,
    { value, remote, planned: 'No architecture changes proposed' },
    kind === 'failed' &&
      !active &&
      value.execution &&
      h(ArchitectResume, { key: value.execution, execution: value.execution }),
    proposal &&
      decision?.action === 'revise' &&
      h(MarkdownView, { content: describeArchitectureDecision(decision), message: true }),
    proposal && h(ArchitectureProposalDialog, { review: proposal }),
  );
}
