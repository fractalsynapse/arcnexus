import { z } from 'zod';
import { summarizeRevisionFeedback } from './revision-feedback.js';

export const architectureReviewLabel = 'Review architecture proposal';
export const architectureReview = z.strictObject({
  kind: z.literal('architecture'),
  id: z.string(),
  baseline: z.string(),
});

export type ArchitectureReview = z.output<typeof architectureReview>;

const identity = architectureReview.omit({ kind: true });
export const architectureDecision = z.discriminatedUnion('action', [
  identity.extend({ action: z.literal('approve') }),
  identity.extend({ action: z.literal('decline') }),
  identity.extend({
    action: z.literal('revise'),
    feedback: z.string().refine((value) => Boolean(value.trim()), 'Supply revision feedback'),
  }),
]);

export type ArchitectureReviewDecision = z.output<typeof architectureDecision>;

/** Describe the recorded decision consistently wherever the exact review appears. */
export function describeArchitectureDecision(decision: ArchitectureReviewDecision) {
  if (decision.action === 'revise')
    return 'Changes requested · ' + summarizeRevisionFeedback(decision.feedback);
  return decision.action === 'approve' ? 'Batch approved' : 'Declined';
}

/** Check the structured reply against the exact open review before storing it. */
export function parseArchitectureDecision(answer: string, review: ArchitectureReview) {
  const choice = architectureDecision.parse(JSON.parse(answer));
  if (choice.id !== review.id || choice.baseline !== review.baseline)
    throw new Error('Architecture answer does not match the proposed batch and baseline');
  return choice;
}

/** Retain the terminal shortcuts for the same exact host question. */
export function readArchitectureDecision(answer: string, review: ArchitectureReview) {
  const shortcut = answer.trim().toLowerCase();
  const { id, baseline } = review;
  if (shortcut === 'approve') return { id, baseline, action: 'approve' } as const;
  if (shortcut === 'skip') return { id, baseline, action: 'decline' } as const;
  return parseArchitectureDecision(answer, review);
}

/** Bind a supplier to observable producer work before the producer's assembly checks. */
export const architectureHandoff = z.strictObject({
  from: z.string().min(1),
  activity: z.string().min(1),
  paths: z.array(z.string().min(1)).nonempty(),
  checks: z.array(z.string().min(1)).nonempty(),
});
export type ArchitectureHandoff = z.output<typeof architectureHandoff>;

export const architectureAssignment = z.strictObject({
  id: z.string().min(1),
  owner: z.string().min(1),
  purpose: z.string().min(1),
  protectedPaths: z.array(z.string()),
  implementationPaths: z.array(z.string()),
  dependsOn: z.array(z.string()),
  handoff: architectureHandoff.optional(),
});
export type ArchitectureAssignment = z.output<typeof architectureAssignment>;

const architectureFileChange = z.strictObject({
  path: z.string(),
  before: z.string().nullable(),
  content: z.string().nullable(),
});

export const architectureProposalDetail = z.strictObject({
  id: z.string(),
  baseline: z.string(),
  purpose: z.string(),
  feedback: z.string().optional(),
  consequences: z.array(z.string()),
  implementation: z.array(z.string()),
  assignments: z.array(architectureAssignment).optional(),
  contribution: z
    .strictObject({
      assignment: z.string(),
      execution: z.string(),
      owner: z.string(),
      authority: z.string(),
      activation: z.string(),
    })
    .optional(),
  files: z.array(architectureFileChange),
  requestedDraft: architectureFileChange.extend({ content: z.string() }).optional(),
});
export type ArchitectureProposalDetail = z.output<typeof architectureProposalDetail>;
