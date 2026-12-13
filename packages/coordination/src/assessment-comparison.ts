import { z } from 'zod';
import {
  findingDecision,
  findingKey,
  findingReference,
  findingSequence,
  type ImprovementRecord,
} from '../../architecture/src/improvement.js';
import { surveyedComponent } from './component-survey.js';

const name = z.string().min(1);
export const comparableAssessmentSelection = z.strictObject({
  component: name,
  activity: name,
  revision: name,
  profile: name,
  model: name,
  reasoning: name,
  execution: name,
  before: findingSequence,
  comparison: z.enum(['same-revision', 'different-revision']).optional(),
});

export const assessmentSummary = findingReference.extend({
  revision: name,
  mode: z.enum(['focused', 'general']),
  coveredComponents: z.array(name),
  componentCount: z.number().int().nonnegative(),
  findings: z.array(
    z.strictObject({
      key: findingKey,
      decision: z.enum(findingDecision.options.map((option) => option.shape.decision.value)),
    }),
  ),
  proposedPaths: z.array(name),
});

export const measuredAssessment = z.strictObject({
  assessment: assessmentSummary,
  effort: surveyedComponent.nullable(),
});

/** Share the compact report summary between the current activation and retained history. */
export function summarizeAssessment(
  reference: z.output<typeof findingReference>,
  record: ImprovementRecord,
) {
  return assessmentSummary.parse({
    ...reference,
    revision: record.revision,
    mode: record.mode,
    coveredComponents: record.coverage.map(({ component }) => component),
    componentCount: record.componentCount,
    findings: record.findings.map(({ key, decision }) => ({ key, decision })),
    proposedPaths: record.proposal?.paths ?? [],
  });
}
