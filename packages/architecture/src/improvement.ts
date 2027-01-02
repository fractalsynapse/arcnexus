import { architectInvocation } from './architect-binding.js';
import { z } from 'zod';
import type { HostTask } from '../../execution/src/index.js';

const text = z.string().trim().min(1);
// Distinct schema identity lets the assignment bind component IDs to its capture.
export const assessmentComponent = text.clone();
export const findingKey = text.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const findingSequence = z.string().regex(/^[1-9][0-9]*$/);
export const findingReference = z.strictObject({ execution: text, sequence: findingSequence });

export const followUp = z.strictObject({ scenario: text, signal: text });

export const proposalCitation = z.union([findingSequence, findingReference]);

export const improvementProposal = z.strictObject({
  key: findingKey,
  boundary: text,
  components: z.array(assessmentComponent).nonempty(),
  observation: text,
  improvement: text,
  success: text,
  comparison: followUp,
  observations: z.array(proposalCitation).nonempty(),
});

const measurement = findingReference.extend({ value: text });
export const effectComparison = z.strictObject({
  scenario: text,
  measure: text,
  baseline: measurement,
  followUp: measurement,
  result: z.enum(['improved', 'unchanged', 'regressed']),
});

const decision = z.strictObject({
  key: findingKey,
  components: z.array(assessmentComponent).nonempty(),
  relatedKeys: z.array(findingKey).optional(),
  reason: text,
});
const sources = z.array(z.strictObject({ path: text, quote: text })).nonempty();
export const implementationDecision = decision.extend({
  decision: z.literal('implementation'),
  owner: assessmentComponent,
  source: sources,
  watchPaths: z.array(text).nonempty(),
  revisit: followUp,
});
export const findingDecision = z.discriminatedUnion('decision', [
  decision.extend({ decision: z.literal('address'), paths: z.array(text).nonempty() }),
  decision.extend({ decision: z.literal('open') }),
  implementationDecision,
  decision.extend({ decision: z.literal('observe'), comparison: effectComparison }),
]);

export const improvementAssessment = z.strictObject({
  coverage: z.array(
    z.strictObject({
      component: assessmentComponent,
      assessment: text,
      source: sources.optional(),
      observations: z.array(findingReference).nonempty().optional(),
    }),
  ),
  findings: z.array(findingDecision),
});
export const requiredImprovementAssessment = improvementAssessment.extend({
  coverage: improvementAssessment.shape.coverage.nonempty(),
});

export const improvementRecord = improvementAssessment.extend({
  dispositions: z
    .record(
      assessmentComponent,
      z.array(z.enum(['improve', 'investigate', 'escalate', 'observe', 'retain', 'unassessed'])),
    )
    .optional(),
  mode: z.enum(['general', 'focused']),
  revision: text,
  componentCount: z.number().int().nonnegative(),
  proposal: z.strictObject({ id: text, paths: z.array(text) }).optional(),
  implementationInputs: z.record(findingKey, z.record(text, text)).optional(),
});

export type ImprovementRecord = z.output<typeof improvementRecord>;
export type ImprovementAssessment = z.output<typeof improvementAssessment>;
export type EffectComparison = z.output<typeof effectComparison>;
export type FindingReference = z.output<typeof findingReference>;

/** Honor the declared assessment output contract at the captured actor binding. */
export function requiresOptimization(task: HostTask, feedback?: string) {
  const { components } = task.capture;
  const actor = architectInvocation(task, feedback).architect;
  return (
    !!actor &&
    components[actor.component]?.activities[actor.activity]?.assessmentReport === 'optimization'
  );
}
