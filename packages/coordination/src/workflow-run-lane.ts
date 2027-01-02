import { z } from 'zod';

export const receiptState = z.enum(['queued', 'running', 'waiting', 'finished']);
export const workflowRunLane = z.strictObject({
  id: z.uuid(),
  execution: z.string().nullable(),
  instruction: z.string(),
  goalId: z.string().nullable(),
  state: receiptState,
  result: z.string().nullable(),
});
export type WorkflowRunLane = z.output<typeof workflowRunLane>;

/** Project the outstanding contribution without exposing credentials or writer leases. */
export const pendingCheck = z
  .strictObject({
    owner: z.string(),
    activity: z.string(),
    command: z.string(),
    provider: z.string(),
  })
  .nullish();
