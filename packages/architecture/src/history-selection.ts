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
  check:
    'Recorded check results with available owner, activity and exit status, plus staging checks.',
  handoff:
    'Requests, replies, escalations, supplier decisions and related activity outcomes across attempts.',
  proposal: 'Recorded architecture drafts, improvement proposals, and decisions.',
  activity: 'Recorded model activations, configuration, and completion.',
  artifact:
    'Search stored evidence by filename or literal text, including unlanded work. Results identify matching names or content and the full artifact digest. Read by execution and sequence.',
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
const observationSelection = findingReference.extend({
  field: name
    .optional()
    .describe('Read only this top-level field. Omit to retrieve the original observation.'),
});
const artifactSelection = findingReference.extend({
  offset: z.string().regex(/^\d+$/).optional(),
  length: z.string().regex(/^\d+$/).optional(),
  encoding: z.enum(['utf8', 'base64']).optional(),
});
export const historySelections = {
  search,
  findings: findingsSelection,
  survey: surveySelection,
  strategies: z
    .strictObject({
      component: name.optional(),
      contribution: name.optional(),
      execution: name.optional(),
    })
    .describe(
      'Selected assignments, declared dependencies and observed contribution costs. Filter by component, execution or named contribution.',
    ),
  economics: z
    .strictObject({
      execution: name,
      against: name.optional(),
      summary: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    })
    .describe(
      'Execution path, contribution effort, check repeats and delivery. Use summary:true for decisions and against for a second execution.',
    ),
  scorecard: z.strictObject({ execution: name }),
  'comparable-assessment': comparableAssessmentSelection,
  observation: observationSelection,
  artifact: artifactSelection,
};
