import type { z } from 'zod';
import type { receiptState, pendingCheck } from '../workflow-run-lane.js';
import type { HumanQuestionDetails } from '../../../architecture/src/browser.js';
import type { RuntimeImage } from '../../../foundation/src/runtime-image.js';
import type { ArchitectureContinuation } from '../architecture-continuation.js';
import type { StagingRecovery } from '../staging-recovery.js';
import type { WorkflowReview } from '../workflow-review.js';

export interface WorkflowGate {
  id: string;
  question: string;
  details?: HumanQuestionDetails;
  review?: WorkflowReview;
}

export interface WorkflowReceipt {
  id: string;
  request: unknown;
  revision: string;
  runtime: RuntimeImage | null;
  state: z.output<typeof receiptState>;
  execution: string | null;
  gate: WorkflowGate | null;
  outcome: unknown;
  version: string;
  parallel: boolean;
  pendingCheck?: z.output<typeof pendingCheck>;
  priority: 'focused' | 'background';
  waitReason: 'capacity' | 'approval' | 'publication' | 'dependency' | null;
  reconcilable?: boolean;
}

export interface ClaimedReceipt extends WorkflowReceipt {
  submittedAt: number | null;
  principal: string;
  reply: string | null;
  documentationDirectories: string[] | null;
  continuation: ArchitectureContinuation | null;
  stagingRecovery: StagingRecovery | null;
}
