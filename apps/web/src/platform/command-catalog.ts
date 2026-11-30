import type { Context } from 'cordis';
import type { WorkflowRequest } from '../../../../packages/commands/src/index.js';
import {
  Subscriptions,
  type CommandOption,
  type Operation,
} from '../../../../packages/ui/src/index.js';

export interface CommandContribution {
  operation: Operation;
  command: WorkflowRequest['command'];
  timeline?: boolean;
  options?: readonly CommandOption[];
  request(instruction?: string, options?: Readonly<Record<string, boolean>>): WorkflowRequest;
}

/** Resolve the hosted command behaviors contributed by trusted browser features. */
export class CommandCatalog {
  private readonly operations = new Map<Operation, CommandContribution>();
  private readonly changes = new Subscriptions();

  readonly subscribe = this.changes.subscribe;

  /** Make a launch and its receipt presentation available until the feature is disposed. */
  register(contribution: CommandContribution) {
    const { operation, command } = contribution;
    if (this.operations.has(operation) || this.receipt(command))
      throw new Error('Duplicate hosted command contribution: ' + command);
    this.operations.set(operation, contribution);
    this.changes.publish();
    return () => {
      this.operations.delete(operation);
      this.changes.publish();
    };
  }

  /** Discover the real launch options offered by the installed features. */
  get options() {
    return [...this.operations.values()].flatMap(({ options }) => options ?? []);
  }

  /** List launchable operations in trusted composition order. */
  get supported() {
    return [...this.operations.keys()];
  }

  /** Resolve a launch from the selected operation. */
  launch(operation: Operation) {
    return this.operations.get(operation);
  }

  /** Resolve where the feature presents questions from a received workflow. */
  receipt(command: WorkflowRequest['command']) {
    return [...this.operations.values()].find((value) => value.command === command);
  }
}

declare module 'cordis' {
  interface Context {
    webCommandCatalog: CommandCatalog;
  }
}

export const commandCatalogPlugin = {
  /** Scope command registrations to this browser composition. */
  apply(context: Context) {
    context.provide('webCommandCatalog', new CommandCatalog());
  },
};
