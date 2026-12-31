import { z } from 'zod';

const verificationIdentity = z.strictObject({
  tree: z.string(),
  base: z.string(),
  capture: z.string(),
  acceptance: z.string(),
  inputs: z.string(),
});

const feedback = z.string().min(1);

const accepted = z.strictObject({
  kind: z.literal('accepted'),
  candidate: z.string().min(1),
  verification: verificationIdentity.optional(),
  feedback,
  criteria: z.array(z.string()),
  research: z.array(z.string()).optional(),
  evidence: z.array(z.string().min(1)).min(1),
  commitMessage: z
    .strictObject({
      subject: z.string().min(1),
      body: z.string(),
    })
    .optional(),
});

const rejected = z.strictObject({
  kind: z.literal('rejected'),
  candidate: z.string().min(1),
  verification: verificationIdentity.optional(),
  feedback,
  research: z.array(z.string()).optional(),
  findings: z
    .array(
      z.strictObject({
        criterion: z.string().min(1),
        owner: z.string().min(1),
        reason: z.string().min(1),
        evidence: z.array(z.string().min(1)).min(1),
      }),
    )
    .min(1),
});

const awaitChecks = z.strictObject({ kind: z.literal('await-checks') });

/** Supply the candidate-bound verdict schema while checks are pending or settled. */
export function verdictResponseSchema(pending = false): Record<string, unknown> {
  const shape = pending
    ? z.discriminatedUnion('kind', [accepted, rejected, awaitChecks])
    : z.discriminatedUnion('kind', [accepted, rejected]);
  const schema = z.toJSONSchema(shape, { target: 'draft-7' });
  delete schema.$schema;
  return { type: 'object', ...schema } as Record<string, unknown>;
}
