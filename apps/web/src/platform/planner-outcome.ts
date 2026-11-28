import { createElement as h, type ReactElement } from 'react';
import {
  CommitLink,
  MarkdownView,
  ObjectiveReviewSummary,
} from '../../../../packages/ui/src/index.js';
import { deliveredPlanRevision, type PlanOutcome } from './plan-outcome.js';
import { RecommendedObjectives } from './recommended-objectives.js';
import type { RecommendationAssessment } from '../../../../packages/planner/src/objective-review.js';
import { PlannerReport } from './planner-report.js';
import { OutcomeLinks } from './outcome-links.js';

export interface OutcomeProps {
  value: PlanOutcome;
  remote?: string;
  project: string;
  revision?: string;
}

/** Present the recorded Plan disposition and its GitHub references. */
export function PlannerOutcome({ value, remote, project, revision }: OutcomeProps): ReactElement {
  const { active, outcome, changedPaths, report, recommendation } = value;
  if (
    !active &&
    outcome?.kind === 'planned' &&
    value.retainedForOnboarding &&
    recommendation?.selected.length
  )
    return h(RetainedRecommendations, { value: recommendation });
  const delivered = deliveredPlanRevision(value);
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h('strong', null, active ? 'Active' : (outcome?.kind ?? 'Recorded')),
    h(OutcomeLinks, { value, remote }),
    outcome?.summary &&
      outcome.summary !== (report?.summary ?? recommendation?.summary) &&
      h(MarkdownView, { content: outcome.summary, message: true }),
    outcome?.reason && h(MarkdownView, { content: outcome.reason, message: true }),
    delivered && h('p', null, 'Merged ', h(CommitLink, { remote, revision: delivered })),
    !!changedPaths?.length &&
      h(
        'small',
        null,
        changedPaths.length + (changedPaths.length === 1 ? ' file changed' : ' files changed'),
      ),
    (report || recommendation) &&
      h(PlannerReport, { report, recommendation, project, revision, delivered }),
  );
}

function RetainedRecommendations({ value }: { value: RecommendationAssessment }) {
  return h(
    'section',
    { className: 'arc-platform-stack' },
    h(
      'strong',
      { role: 'status' },
      value.selected.length === 1 ? 'Objective draft retained' : 'Objective drafts retained',
    ),
    h(RecommendedObjectives, { value }),
    h('small', null, 'Saved as a draft in an earlier Plan.'),
    h(ObjectiveReviewSummary, value),
  );
}
