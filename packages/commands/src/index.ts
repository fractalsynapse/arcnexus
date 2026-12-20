import type { Context } from 'cordis';
import type { InspectionInput } from '../../agent/src/index.js';
import type { TaskInput, TaskObserver } from '../../workflow/src/index.js';
import type { ArchitectureDraft } from '../../architecture/src/file-draft.js';
export { dispatchWorkflow, workflowRequest, type WorkflowRequest } from './request.js';
export { commandInspectionPlugin } from './inspection-data.js';
export { hostedCommandsDataPlugin } from './hosted-data.js';
export {
  WorkflowRetryUnavailable,
  WorkflowRetryUnavailable as ArchitectureResumeUnavailable,
} from './hosted-retry.js';
export {
  currentWorkflow,
  workflowAnswer,
  workflowReceipt,
  workflowRetry,
  workflowSelection,
  workflowSubmission,
} from './browser.js';

declare module 'cordis' {
  interface Context {
    commands: {
      inspect: Context['agent']['inspect'];
      checkOwnership: Context['architecture']['checkOwnership'];
      planTask(
        directory: string,
        objective: string | undefined,
        observer: TaskObserver,
        signal: AbortSignal,
      ): ReturnType<Context['workflow']['run']>;
      updateArchitecture(
        directory: string,
        input: string | ArchitectureDraft | undefined,
        observer: TaskObserver,
        signal: AbortSignal,
        continuation?: TaskInput['continuation'],
        activity?: string,
      ): ReturnType<Context['workflow']['update']>;
      runTask(
        input: TaskInput,
        observer: TaskObserver,
        signal: AbortSignal,
      ): ReturnType<Context['workflow']['run']>;
      runRound: Context['workflow']['round'];
      refine: Context['workflow']['refine'];
    };
  }
}

export const commandsPlugin = {
  inject: ['agent', 'architecture', 'workflow'],
  /** Delegate structured commands to their owning application services. */
  apply(context: Context) {
    context.provide('commands', {
      inspect: (input: InspectionInput) => context.agent.inspect(input),
      checkOwnership: (directory) => context.architecture.checkOwnership(directory),
      planTask: (directory, objective, observer, signal) =>
        context.workflow.run(
          {
            directory,
            goal: objective ?? 'Map the project’s standing goals',
            planning: objective === undefined ? 'exploration' : 'objective',
            scope: 'plan:objective',
          },
          observer,
          signal,
        ),
      updateArchitecture: bindArchitectureUpdate(context.workflow),
      runTask: (input: TaskInput, observer: TaskObserver, signal: AbortSignal) =>
        context.workflow.run(input, observer, signal),
      runRound: (directory, observer, signal) =>
        context.workflow.round(directory, observer, signal),
      refine: (directory, rounds, observer, signal) =>
        context.workflow.refine(directory, rounds, observer, signal),
    });
  },
};

function bindArchitectureUpdate(
  workflow: Context['workflow'],
): Context['commands']['updateArchitecture'] {
  return (directory, input, observer, signal, continuation, activity) =>
    workflow.update(
      directory,
      input,
      observer,
      signal,
      undefined,
      undefined,
      continuation,
      activity,
    );
}
