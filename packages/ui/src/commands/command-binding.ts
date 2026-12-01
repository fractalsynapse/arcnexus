import type { HumanQuestionDetails } from '../../../architecture/src/browser.js';
import type { WorkflowReview } from '../../../coordination/src/workflow-review.js';
import type { CommandOption } from './command-options.js';
import type { TokenUsage } from '../content/token-pair.js';

export const operations = {
  plan: 'Plan',
  architect: 'Architect',
  run: 'Run',
  steer: 'Steer',
} as const;

export type Operation = keyof typeof operations;

export interface CommandRequest {
  operation: Operation;
  instruction: string;
  workspace: string;
  options?: Readonly<Record<string, boolean>>;
}

export interface CommandState {
  status:
    | 'Unavailable'
    | 'Idle'
    | 'Active'
    | 'Waiting'
    | 'Blocked'
    | 'Failed'
    | 'Completed'
    | 'Cancelled';
  scope?: string;
  gate?: {
    id: string;
    key: string;
    question: string;
    details?: HumanQuestionDetails;
    review?: WorkflowReview;
    inTimeline?: boolean;
  };
  disconnected?: boolean;
  canCancel?: boolean;
  supported: readonly Operation[];
  requestId?: string;
  command?: string;
  operation?: Operation;
  execution?: string;
  metrics?: ReadonlyArray<readonly [label: string, value: string | TokenUsage]>;
}

export interface CommandBinding {
  options?: readonly CommandOption[];
  getSnapshot(): CommandState;
  subscribe(listener: () => void): () => void;
  submit?(request: CommandRequest): Promise<void>;
  answer?(gate: string, answer: string): Promise<void>;
  refine?(): Promise<void>;
  cancel?(request: string): Promise<void>;
}
