import type { RecommendationAssessment } from '../../../../packages/planner/src/objective-review.js';
import type { Proposal } from '../../../../packages/planner/src/proposal.js';
import type { RecordedOutcome } from './execution-outcome.js';

export interface PlanOutcome extends RecordedOutcome {
  active: boolean;
  report?: Proposal;
  recommendation?: RecommendationAssessment;
  retainedForOnboarding?: boolean;
}

/** Resolve the verified guide revision recorded by a completed delivery. */
export function deliveredPlanRevision(value?: PlanOutcome) {
  return value?.outcome?.kind === 'merged' ? value.outcome.commit : undefined;
}
