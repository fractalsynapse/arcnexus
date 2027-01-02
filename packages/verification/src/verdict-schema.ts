import { z } from 'zod';

const verificationIdentity = z.strictObject({
  tree: z.string(),
  base: z.string(),
  capture: z.string(),
  acceptance: z.string(),
  inputs: z.string(),
});

/** Supply one provider-safe object schema covering every allowed verdict field. */
export function verdictResponseSchema(pending = false): Record<string, unknown> {
  const shape = z.strictObject({
    kind: z.enum(pending ? ['accepted', 'rejected', 'await-checks'] : ['accepted', 'rejected']),
    candidate: z.string(),
    verification: verificationIdentity,
    feedback: z.string(),
    criteria: z.array(z.string()),
    research: z.array(z.string()),
    evidence: z.array(z.string()),
    commitMessage: z.strictObject({ subject: z.string(), body: z.string() }),
    findings: z.array(
      z.strictObject({
        criterion: z.string(),
        owner: z.string(),
        reason: z.string(),
        evidence: z.array(z.string()),
      }),
    ),
  });
  const schema = z.toJSONSchema(shape, { target: 'draft-7' });
  delete schema.$schema;
  return schema as Record<string, unknown>;
}
