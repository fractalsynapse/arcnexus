import { z } from 'zod';
import { findingKey, findingSequence, findingReference } from './improvement.js';
const name = z.string().trim().min(1);
const status = z.enum(['open', 'awaiting-effect', 'improved']);
const attention = z.enum(['guide', 'implementation', 'effect']);
const findingsSelection = z.strictObject({
  key: findingKey.optional(),
  component: z.string().min(1).optional(),
  status: z.enum(['unresolved', ...status.options]).optional(),
  attention: attention.optional(),
});

const surveySelection = z.strictObject({
  groupBy: z.enum(['component', 'activity']).optional(),
  component: name.optional(),
  activity: name.optional(),
  execution: name.optional(),
  after: findingSequence.optional(),
  through: findingSequence.optional(),
});
const comparableAssessmentSelection = z.strictObject({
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
export const historyTypes = {
  receipt: 'Command receipt, current state, captured revision and landed commit.',
  outcome: 'Latest recorded outcome per execution, including completed and failed runs.',
  check: 'Recorded check results and staging checks.',
  handoff: 'Recorded requests, replies, and escalations.',
  proposal: 'Recorded architecture drafts, improvement proposals, and decisions.',
  activity: 'Recorded model activations, configuration, and completion.',
  artifact: 'Stored evidence discoverable by name and readable by execution and sequence.',
  reflection: 'Pending, failed, or completed Reflection observations.',
} as const;

const kind = z.enum(Object.keys(historyTypes) as (keyof typeof historyTypes)[]);
const sequence = findingSequence;
const search = z.strictObject({
  kind,
  query: z.string().trim().min(1).optional(),
  execution: z.string().min(1).optional(),
  after: sequence.optional(),
  through: sequence.optional(),
});
const observationSelection = findingReference;
const artifactSelection = observationSelection.extend({
  offset: z.string().regex(/^\d+$/).optional(),
  length: z.string().regex(/^\d+$/).optional(),
  encoding: z.enum(['utf8', 'base64']).optional(),
});
export const historySelections = {
  search,
  findings: findingsSelection,
  survey: surveySelection,
  scorecard: z.strictObject({ execution: name }),
  'comparable-assessment': comparableAssessmentSelection,
  observation: observationSelection,
  artifact: artifactSelection,
};
