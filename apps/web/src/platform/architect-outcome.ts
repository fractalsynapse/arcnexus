import { createElement as h } from 'react';
import { CommitLink, MarkdownView } from '../../../../packages/ui/src/index.js';
import {
  describeArchitectureDecision,
  type ArchitectureReview,
  type ArchitectureReviewDecision,
} from '../../../../packages/architecture/src/review.js';
import type { TaskOutcome } from '../../../../packages/workflow/src/services.js';
import { ArchitectureProposalDialog } from './architecture-proposal-dialog.js';
import type { ExecutionOutcomeProps } from './execution-display.js';
import { OutcomeLinks } from './outcome-links.js';
import { ArchitectResume } from './architect-resume.js';

interface ArchitectResult {
  execution?: string;
  active?: boolean;
  proposal?: ArchitectureReview;
  decision?: ArchitectureReviewDecision;
  issue?: string;
  pull?: { url: string; state?: string };
  outcome?: { kind?: TaskOutcome['kind']; reason?: string; commit?: string } | null;
}

const outcomeLabels = {
  blocked: 'Waiting',
  cancelled: 'Cancelled',
  failed: 'Failed',
  invalid: 'Unable to run Architect',
  merged: 'Verified on staging',
  planned: 'No architecture changes proposed',
  satisfied: 'Requirements already satisfied',
} satisfies Record<TaskOutcome['kind'], string>;

/** Show the decision, delivery links and available actions for the selected Architect run. */
export function ArchitectOutcome({ value, remote }: ExecutionOutcomeProps<ArchitectResult>) {
  const { active, outcome, proposal, decision } = value;
  const kind = outcome?.kind;
  const label = kind ? outcomeLabels[kind] : 'Recorded';
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h('strong', null, active ? 'Active' : label),
    kind === 'failed' &&
      !active &&
      value.execution &&
      h(ArchitectResume, { key: value.execution, execution: value.execution }),
    h(OutcomeLinks, { value, remote }),
    outcome?.reason && h(MarkdownView, { content: outcome.reason, message: true }),
    kind === 'merged' && outcome?.commit && h(CommitLink, { remote, revision: outcome.commit }),
    proposal &&
      decision &&
      h(MarkdownView, { content: describeArchitectureDecision(decision), message: true }),
    proposal && h(ArchitectureProposalDialog, { review: proposal }),
  );
}
