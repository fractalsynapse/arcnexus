import { z } from 'zod';

const text = z.string();
export const requiredCheckAssignment = z.strictObject({
  id: text,
  receipt: text,
  execution: text,
  run: z.number().int(),
  candidate: text,
  authority: text,
  owner: text,
  activity: text,
  check: z.strictObject({
    operation: text,
    parameters: z.record(text, z.unknown()),
  }),
  provider: text,
  runtime: text,
  fixture: text,
  attempt: text,
});
export const requiredCheckResult = z.strictObject({
  assignment: requiredCheckAssignment,
  outcome: z.unknown(),
  artifacts: z.array(text),
});

export type RequiredCheckAssignment = z.infer<typeof requiredCheckAssignment>;
export type RequiredCheckResult = z.infer<typeof requiredCheckResult>;
