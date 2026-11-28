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
