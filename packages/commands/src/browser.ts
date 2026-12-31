import { z } from 'zod';
import { humanQuestionDetails } from '../../architecture/src/browser.js';
import { runtimeImageSchema } from '../../foundation/src/runtime-image.js';
import { workflowReview } from '../../coordination/src/workflow-review.js';
import {
  receiptState,
  workflowRunLane,
  pendingCheck,
} from '../../coordination/src/workflow-run-lane.js';
import { recordedRequest, workflowRequest } from './request.js';

const receiptVersion = z.string().regex(/^\d+$/);
export const workflowSelection = z.strictObject({ id: z.uuid() });
export const workflowRetry = workflowSelection.extend({ version: receiptVersion.optional() });
export const workflowReceipt = z.strictObject({
  id: z.uuid(),
  request: recordedRequest,
  revision: z.string(),
  runtime: runtimeImageSchema.nullable().optional(),
  state: receiptState,
  execution: z.string().nullable(),
  gate: z
    .strictObject({
      id: z.string(),
      question: z.string(),
      details: humanQuestionDetails.optional(),
      review: workflowReview.optional(),
    })
    .nullable(),
  outcome: z.unknown(),
  version: receiptVersion.optional(),
  parallel: z.boolean().optional(),
  pendingCheck,
  priority: z.enum(['focused', 'background']).optional(),
  waitReason: z.enum(['capacity', 'approval', 'publication', 'dependency']).nullable().optional(),
  reconcilable: z.boolean().optional(),
  retryable: z.boolean().optional(),
});

export const workflowSubmission = workflowSelection.extend({
  request: workflowRequest,
  dependsOn: z.array(z.uuid()).optional(),
});
export const architectureResumeSelection = z.strictObject({ execution: z.string().min(1) });
export const architectureResumeRoute = '/architect/{execution}/resume';
export const architectureResumePath = (execution: string) =>
  architectureResumeRoute.replace('{execution}', encodeURIComponent(execution));
export const architectureResumeInput = architectureResumeSelection.extend(workflowSelection.shape);
export const architectureResumeStatus = z.discriminatedUnion('available', [
  z.strictObject({ available: z.literal(true) }),
  z.strictObject({ available: z.literal(false), reason: z.string() }),
]);
export type ArchitectureResumeStatus = z.output<typeof architectureResumeStatus>;
export const workflowAnswer = workflowSelection.extend({
  gate: z.string(),
  answer: z.string().refine((answer) => Boolean(answer.trim())),
});

export const currentWorkflow = z.strictObject({
  canSubmit: z.boolean(),
  canSubmitTask: z.boolean().optional(),
  receipt: workflowReceipt.nullable(),
});

export type CurrentWorkflow = z.output<typeof currentWorkflow>;
export type Receipt = z.output<typeof workflowReceipt>;

export const workflowReceipts = z.strictObject({ entries: z.array(workflowReceipt) });

export const workflowRunLanes = z.strictObject({ entries: z.array(workflowRunLane) });
export type { WorkflowRunLane } from '../../coordination/src/workflow-run-lane.js';
