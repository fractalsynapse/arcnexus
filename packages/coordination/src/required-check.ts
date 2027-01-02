import { z } from 'zod';

const text = z.string().regex(/\S/);
export const requiredCheckAssignment = z.strictObject({
  id: text,
  receipt: text,
  milestone: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  execution: text,
  run: z.number().int(),
  candidate: text,
  authority: text,
  owner: text,
  activity: text,
  check: z.strictObject({
    command: text,
    input: text,
  }),
  provider: text,
  runtime: text,
  fixture: text,
  attempt: text,
});
export const requiredCheckResult = z.strictObject({
  assignment: requiredCheckAssignment,
  outcome: z
    .strictObject({
      kind: z.enum([
        'passed',
        'failed',
        'interrupted',
        'unavailable',
        'skipped',
        'setup-failed',
        'cleanup-failed',
      ]),
      exit: z.number().int().nullable(),
      tests: z
        .strictObject({
          total: z.int().nonnegative(),
          passed: z.int().nonnegative(),
          failed: z.int().nonnegative(),
          cancelled: z.int().nonnegative(),
          skipped: z.int().nonnegative(),
          todo: z.int().nonnegative(),
        })
        .optional(),
      assertion: text.optional(),
      evidence: z.array(text).optional(),
    })
    .refine(({ kind, exit }) => {
      if (kind === 'passed') return exit === 0;
      if (kind === 'failed') return exit !== null && exit !== 0;
      return exit === null;
    }, 'Outcome conflicts with observed exit'),
  artifacts: z.array(text).nonempty(),
});

export type RequiredCheckAssignment = z.infer<typeof requiredCheckAssignment>;
export type RequiredCheckResult = z.infer<typeof requiredCheckResult>;
