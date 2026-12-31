import { z } from 'zod';

const verificationIdentity = z.strictObject({
  tree: z.string(),
  base: z.string(),
  capture: z.string(),
  acceptance: z.string(),
  inputs: z.string(),
});

const feedback = z.string().min(1);

/** Supply one provider-safe object schema covering allowed verdict variants. */
export function verdictResponseSchema(pending = false): Record<string, unknown> {
  const shape = z.strictObject({
    kind: z.enum(pending ? ['accepted', 'rejected', 'await-checks'] : ['accepted', 'rejected']),
    candidate: z.string().min(1).optional(),
    verification: verificationIdentity.optional(),
    feedback: feedback.optional(),
    criteria: z.array(z.string()).optional(),
    research: z.array(z.string()).optional(),
    evidence: z.array(z.string().min(1)).optional(),
    commitMessage: z.strictObject({ subject: z.string().min(1), body: z.string() }).optional(),
    findings: z
      .array(
        z.strictObject({
          criterion: z.string().min(1),
          owner: z.string().min(1),
          reason: z.string().min(1),
          evidence: z.array(z.string().min(1)).min(1),
        }),
      )
      .optional(),
  });
  const schema = z.toJSONSchema(shape, { target: 'draft-7' });
  delete schema.$schema;
  return schema as Record<string, unknown>;
}
