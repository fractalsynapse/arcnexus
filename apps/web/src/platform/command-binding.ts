import { Subscriptions } from '../../../../packages/ui/src/index.js';
import type { Context } from 'cordis';
import {
  architectureResumePath,
  workflowReceipt,
  type CurrentWorkflow,
} from '../../../../packages/commands/src/browser.js';
import type { WorkflowRequest } from '../../../../packages/commands/src/index.js';
import type { CommandRequest, CommandState } from '../../../../packages/ui/src/index.js';
import { dockState, followCommands, unavailable } from './command-stream.js';
import { GatewayFailure } from './gateway-client.js';
import type { CommandCatalog } from './command-catalog.js';
import type { WebCommands } from '../plugins/command-binding-plugin.js';
import type { BrowserPlatform } from './browser-platform.js';

type Connection = {
  base: string;
  id: string;
  abort: AbortController;
  updates: number;
  superseded: Set<string>;
};
/** Keep the web dock bound to the selected project's durable command receipt. */
class PlatformCommands implements WebCommands {
  private readonly subscriptions = new Subscriptions();
  private snapshot: CommandState = unavailable;
  private current?: CurrentWorkflow;
  private connection?: Connection;
  private submission?: { id: string; fingerprint: string };
  private sequence = 0;

  /** Bind commands to the same active project and client as the browser displays. */
  constructor(
    private readonly platform: BrowserPlatform,
    private readonly catalog: CommandCatalog,
  ) {}

  /** Observe the active browser scope until the Cordis plugin is disposed. */
  mount() {
    const unsubscribe = this.platform.session.subscribe(this.connect);
    const unregister = this.catalog.subscribe(() => this.updateDock());
    this.connect();
    return () => {
      unsubscribe();
      unregister();
      this.connection?.abort.abort();
    };
  }

  /** Allow the reusable dock and header to consume one live state. */
  getSnapshot = () => this.snapshot;

  /** Notify consumers only through the selected scope's binding. */
  subscribe = this.subscriptions.subscribe;

  /** Send the selected dock instruction using the Commands owner's request variants. */
  async submit({ operation, instruction, options }: CommandRequest) {
    const launch = this.catalog.launch(operation);
    if (!launch) throw new Error('This command is unavailable in the current application.');
    const input = instruction.trim() ? instruction : undefined;
    await this.submitWorkflow(launch.request(input, options));
  }

  /** Expose just the options contributed by installed command features. */
  get options() {
    return this.catalog.options;
  }

  /** Resume a selected Architect execution using the original server-retained request. */
  resumeArchitect = (execution: string, id: string) =>
    this.mutate(architectureResumePath(execution), { id });

  /** Bind actions to the explicitly selected receipt rather than today's latest result. */
  receiptActions = (receipt: string) => ({
    answer: (key: string, answer: string) => {
      const prefix = receipt + '/';
      if (!key.startsWith(prefix))
        return Promise.reject(new Error('This question belongs to another task.'));
      return this.mutate(
        '/' + prefix + 'answer',
        { gate: key.slice(prefix.length), answer },
        receipt,
      );
    },
    cancel: () => this.mutate('/' + receipt + '/cancel', undefined, receipt),
    retry: () => this.mutate('/' + receipt + '/retry', undefined, receipt),
  });

  /** Start one refinement round, matching the foreground default. */
  refine = () => this.submitWorkflow({ command: 'refine', rounds: '1' });

  /** Submit only the exact gate that was rendered in the current receipt. */
  async answer(key: string, answer: string) {
    const receipt = this.current?.receipt;
    if (!receipt?.gate || this.snapshot.gate?.key !== key)
      throw new Error('This question is no longer open.');
    await this.receiptActions(receipt.id).answer(key, answer);
  }

  /** Cancel the same receipt the dock rendered. */
  async cancel(request: string) {
    if (this.current?.receipt?.id !== request || !this.snapshot.canCancel)
      throw new Error('This run is no longer active.');
    await this.receiptActions(request).cancel();
  }

  /** Keep the submission UUID stable if the result was lost and the user retries. */
  async submitWorkflow(request: WorkflowRequest) {
    const { supported } = this.snapshot;
    const launch = this.catalog.receipt(request.command);
    const allowed = launch ? supported.includes(launch.operation) : request.command === 'refine';
    if (!supported.length || !allowed)
      throw new Error('Commands are unavailable for this project.');
    if (this.snapshot.canCancel && request.command === 'task_run' && request.goal === undefined)
      throw new Error('Enter a task goal to run alongside an active execution.');
    const fingerprint = JSON.stringify(request);
    if (this.submission?.fingerprint !== fingerprint)
      this.submission = { id: crypto.randomUUID(), fingerprint };
    const pending = this.submission;
    await this.mutate('', { id: pending.id, request });
    if (this.submission === pending) this.submission = undefined;
  }

  /** Close the previous project's subscription before opening the new scope. */
  private connect = (retry = false) => {
    const { project } = this.platform.session.getSnapshot();
    const base = project && '/projects/' + encodeURIComponent(project.id) + '/commands';
    const prior = this.connection;
    const same = Boolean(prior && prior.base === base);
    if (same && !retry) return;
    prior?.abort.abort();
    this.connection = undefined;
    if (!same) {
      this.current = undefined;
      this.submission = undefined;
    }
    if (!base) return this.publish(unavailable);
    const id = same && prior ? prior.id : String(++this.sequence);
    const scope = {
      base,
      id,
      abort: new AbortController(),
      updates: 0,
      superseded: same ? prior!.superseded : new Set<string>(),
    };
    this.connection = scope;
    this.publish(
      this.current ? dockState(this.current, id, this.catalog) : { ...unavailable, scope: id },
    );
    this.listen(scope);
  };

  /** Apply only receipt snapshots belonging to the current stream. */
  private listen(scope: Connection) {
    followCommands(
      this.platform.gateway,
      scope.base,
      scope.abort.signal,
      (connected) => {
        if (this.connection === scope && !scope.abort.signal.aborted)
          this.publish({ ...this.snapshot, disconnected: !connected });
      },
      (value) => this.receive(scope, value),
    );
  }

  /** Post to the captured scope and keep a newer streamed receipt if it already arrived. */
  private async mutate(path: string, input?: object, receipt?: string) {
    const scope = this.connection;
    if (!scope) throw new Error('Select an active project.');
    const previous = this.current?.receipt?.id;
    const updates = scope.updates;
    const response = await this.post(scope, path, input);
    if (this.connection !== scope || !this.current) return;
    // Versioned receipts arrive on the authoritative current stream. Its active selection may rotate.
    if (response.version) return this.publish({ ...this.snapshot });
    const current = this.current.receipt?.id;
    if (receipt && (response.id !== receipt || current !== receipt)) return;
    if (current !== previous || (scope.updates !== updates && current === response.id)) return;
    this.receive(scope, { ...this.current, receipt: response });
  }

  /** Keep a newer admission even when an earlier receipt arrives from either transport. */
  private receive(scope: Connection, value: CurrentWorkflow) {
    if (this.connection !== scope) return;
    const previous = this.current?.receipt;
    const next = value.receipt;
    const outdated =
      !!previous &&
      (!next ||
        (!next.version && scope.superseded.has(next.id)) ||
        (previous.id === next.id &&
          !!previous.version &&
          !!next.version &&
          BigInt(next.version) < BigInt(previous.version)));
    const receipt = outdated ? previous : next;
    if (!outdated) {
      if (previous && previous.id !== receipt?.id) scope.superseded.add(previous.id);
      scope.updates += 1;
    }
    this.current = { ...value, receipt };
    this.updateDock();
  }

  /** Refresh observers after the receipt or the installed command features change. */
  private updateDock() {
    if (!this.current || !this.connection) return;
    this.publish({
      ...dockState(this.current, this.connection.id, this.catalog),
      disconnected: this.snapshot.disconnected,
    });
  }

  /** Recheck availability and retained questions after a refused operation. */
  private async post(scope: Connection, path: string, input?: object) {
    try {
      return workflowReceipt.parse(
        await this.platform.gateway.read(scope.base + path, {
          method: 'POST',
          body: input && JSON.stringify(input),
        }),
      );
    } catch (error) {
      if (
        this.connection === scope &&
        error instanceof GatewayFailure &&
        [403, 409].includes(error.status)
      )
        this.connect(true);
      throw error;
    }
  }

  /** Publish one immutable state for all mounted consumers. */
  private publish(snapshot: CommandState) {
    const completed =
      snapshot.status === 'Completed' &&
      (this.snapshot.status !== snapshot.status || this.snapshot.requestId !== snapshot.requestId);
    this.snapshot = snapshot;
    this.subscriptions.publish();
    if (completed) void this.platform.session.refreshRevision();
  }
}

export const platformCommandsPlugin = {
  inject: ['webPlatform', 'webCommandCatalog'],
  /** Publish the REST-backed command binding only in the operator platform composition. */
  apply(context: Context) {
    const commands = new PlatformCommands(context.webPlatform, context.webCommandCatalog);
    context.provide('webCommands', commands);
    context.effect(() => commands.mount());
  },
};
