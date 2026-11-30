import type { WorkflowRequest } from '../../../../packages/commands/src/index.js';
import type { Context } from 'cordis';
import type { CommandBinding } from '../../../../packages/ui/src/index.js';

export type WebCommands = CommandBinding & {
  submitWorkflow?(request: WorkflowRequest): Promise<void>;
  receiptActions?(receipt: string): {
    answer(key: string, answer: string): Promise<void>;
    cancel(): Promise<void>;
    retry(): Promise<void>;
  };
  resumeArchitect?(execution: string, id: string): Promise<void>;
};

declare module 'cordis' {
  interface Context {
    webCommands: WebCommands;
  }
}

export function commandBindingPlugin(binding: CommandBinding) {
  return {
    /** Publish the command binding selected for this web composition. */
    apply(context: Context) {
      context.provide('webCommands', binding);
    },
  };
}
