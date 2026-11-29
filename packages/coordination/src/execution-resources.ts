import { z } from 'zod';

export const executionPhase = z.enum(['plan', 'architect']);
export type ExecutionPhase = z.infer<typeof executionPhase>;

export const executionReference = z.strictObject({
  execution: z.string(),
  attempt: z.string().optional(),
  revision: z.string(),
  active: z.boolean(),
  startedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type ExecutionReference = z.infer<typeof executionReference>;

export function executionResource(phase: ExecutionPhase) {
  return phase + '-executions';
}

export function executionNotice(phase: ExecutionPhase) {
  return phase + '-change';
}

/** Identify a staging receipt's recorded pull request without inventing a link. */
export function recordedPullReference(evidence?: readonly unknown[]) {
  return evidence?.find(
    (value): value is string =>
      typeof value === 'string' &&
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(value),
  );
}
