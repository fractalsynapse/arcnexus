import type { RecommendationAssessment } from '../../../../packages/planner/src/objective-review.js';
import type { Proposal } from '../../../../packages/planner/src/proposal.js';

export interface PlanOutcome {
  active: boolean;
  report?: Proposal;
  recommendation?: RecommendationAssessment;
  retainedForOnboarding?: boolean;
  changedPaths?: readonly string[];
  issue?: string;
  pull?: { url: string; state?: string } | null;
  outcome?: { kind?: string; commit?: string; summary?: string; reason?: string } | null;
}

/** Resolve the verified guide revision recorded by a completed delivery. */
export function deliveredPlanRevision(value?: PlanOutcome) {
  return value?.outcome?.kind === 'merged' ? value.outcome.commit : undefined;
}
