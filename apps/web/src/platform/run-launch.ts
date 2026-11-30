import type { Context } from 'cordis';

export const runLaunchPlugin = {
  inject: ['webCommandCatalog'],
  /** Contribute the existing Run command while its workspace is being built. */
  apply(context: Context) {
    context.effect(() =>
      context.webCommandCatalog.register({
        operation: 'run',
        command: 'task_run',
        request: (goal) => ({ command: 'task_run', goal }),
      }),
    );
  },
};
