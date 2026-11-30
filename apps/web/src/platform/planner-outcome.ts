import { createElement as h, type ReactElement } from 'react';
import { MarkdownView, ObjectiveReviewSummary } from '../../../../packages/ui/src/index.js';
import { deliveredPlanRevision, type PlanOutcome } from './plan-outcome.js';
import { RecommendedObjectives } from './recommended-objectives.js';
import type { RecommendationAssessment } from '../../../../packages/planner/src/objective-review.js';
import { PlannerReport } from './planner-report.js';
import { ExecutionOutcome } from './execution-outcome.js';

export interface OutcomeProps {
  value: PlanOutcome;
  remote?: string;
  project: string;
  revision?: string;
}

/** Present the recorded Plan disposition and its GitHub references. */
export function PlannerOutcome({ value, remote, project, revision }: OutcomeProps): ReactElement {
  const { active, outcome, report, recommendation } = value;
  if (
    !active &&
    outcome?.kind === 'planned' &&
    value.retainedForOnboarding &&
    recommendation?.selected.length
  )
    return h(
      ExecutionOutcome,
      { value, remote, planned: 'Objective drafts retained' },
      h(RetainedRecommendations, { value: recommendation }),
    );
  const delivered = deliveredPlanRevision(value);
  return h(
    ExecutionOutcome,
    { value, remote, planned: 'Planning complete' },
    outcome?.summary &&
      outcome.summary !== (report?.summary ?? recommendation?.summary) &&
      h(MarkdownView, { content: outcome.summary, message: true }),
    (report || recommendation) &&
      h(PlannerReport, { report, recommendation, project, revision, delivered }),
  );
}

function RetainedRecommendations({ value }: { value: RecommendationAssessment }) {
  return h(
    'section',
    { className: 'arc-platform-stack' },
    h(RecommendedObjectives, { value }),
    h('small', null, 'Saved as a draft in an earlier Plan.'),
    h(ObjectiveReviewSummary, value),
  );
}
