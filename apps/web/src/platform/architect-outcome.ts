import { createElement as h } from 'react';
import type { ArchitectureReviewDecision } from '../../../../packages/architecture/src/review.js';
import type { ExecutionOutcomeProps } from './execution-display.js';
import { ExecutionOutcome, type RecordedOutcome } from './execution-outcome.js';
import { ArchitectResume } from './architect-resume.js';
import { AgentOutcomes } from './agent-outcomes.js';
import type { ModelResponseReference } from '../../../../packages/coordination/src/execution-resources.js';

interface ArchitectResult extends RecordedOutcome {
  execution?: string;
  decision?: ArchitectureReviewDecision;
  agentResponses?: readonly ModelResponseReference[];
}

/** Show the decision, delivery links and available actions for the selected Architect run. */
export function ArchitectOutcome({ value, remote }: ExecutionOutcomeProps<ArchitectResult>) {
  const { active, outcome, decision } = value;
  const kind = outcome?.kind;
  return h(
    ExecutionOutcome,
    {
      value,
      remote,
      planned:
        decision?.action === 'decline'
          ? 'Architecture proposal declined'
          : 'No architecture changes proposed',
    },
    h(AgentOutcomes, { responses: value.agentResponses }),
    kind === 'failed' &&
      !active &&
      value.execution &&
      h(ArchitectResume, { key: value.execution, execution: value.execution }),
  );
}
