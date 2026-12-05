import type { Context } from 'cordis';
import { appendFileSync } from 'node:fs';
import { posix } from 'node:path';
import { z } from 'zod';
import { CodexEvents } from './codex-events.js';
import {
  AppServerEvents,
  modelCapacityFailure,
  turnResult,
  type AppServerNotification,
} from './app-server-events.js';
import {
  appServerCapacityBackoff,
  capacityBackoffDelay,
  waitForCapacity,
} from './app-server-capacity.js';
import {
  codexMcpBinding,
  codexTrustFeatures,
  type CodexActivation,
  type CodexHarness,
} from './codex-harness.js';

export type { AppServerNotification } from './app-server-events.js';

export interface AppServerPort {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  subscribe(
    thread: string,
    notify: (event: AppServerNotification) => void,
    failure: (error: unknown) => void,
  ): () => void;
}

const identity = z.object({ id: z.string().min(1) });

/** Bind every activation to the exact credential-free environment selected by the trusted launcher. */
export class AppServerHarness implements CodexHarness {
  /** Bind activations to the environment admitted by the trusted launcher. */
  constructor(
    private readonly server: AppServerPort,
    private readonly environmentId: string,
    readonly mcpSocketDirectory?: string,
    private readonly capacityDelay?: bigint,
  ) {
    if (!environmentId) throw new Error('An explicit App Server worker environment is required');
  }

  /** Subscribe through the turn and unload the ephemeral thread after the last evidence. */
  async activate(activation: CodexActivation) {
    activation.signal.throwIfAborted();
    if (activation.tools.stderr)
      appendFileSync(
        activation.tools.stderr,
        'Unavailable: App Server does not expose per-activation process stderr.\n',
        { mode: 0o600 },
      );
    const threadId = await this.startThread(activation);
    const detach = () => this.server.request('thread/unsubscribe', { threadId });
    let result: unknown;
    try {
      result = await this.runThread(threadId, activation);
    } catch (error) {
      await detach().catch(() => {});
      throw error;
    }
    await detach();
    return result;
  }

  /** Continue only after a terminal overload, retaining the same project thread and tools. */
  private async runThread(threadId: string, activation: CodexActivation) {
    const events = new AppServerEvents();
    let delay = this.capacityDelay;
    let input = activation.view.request.input;
    for (;;) {
      try {
        return await new AppServerTurn(this.server, threadId, activation, events).run(input);
      } catch (error) {
        if (!(error instanceof ModelCapacityError) || delay === undefined) throw error;
        const retry = {
          type: 'arcnexus.capacityRetry',
          error: { code: 'serverOverloaded', message: error.message, willRetry: true },
          delayMs: delay.toString(),
        };
        writeObservation(activation, retry);
        await waitForCapacity(delay, activation.signal);
        delay *= 2n;
        input =
          'Continue the original approved activity. Use retained tool results and completed effects.';
      }
    }
  }

  /** Apply the captured model, explicit remote workspace and only the activity's bound tools. */
  private async startThread({ view, tools }: CodexActivation) {
    const { options } = view.request;
    const cwd = options.workingDirectory;
    if (!posix.isAbsolute(cwd)) throw new Error('App Server requires an absolute worker path');
    const { thread } = z.object({ thread: identity }).parse(
      await this.server.request('thread/start', {
        ...appServerThreadParameters(
          this.environmentId,
          cwd,
          options.model,
          options.webSearchMode,
          tools.url,
        ),
      }),
    );
    return thread.id;
  }
}

/** Reconstruct all native capabilities from trusted workspace and activity inputs. */
export function appServerThreadParameters(
  environmentId: string,
  cwd: string,
  model: string,
  webSearch: string,
  tools: string,
) {
  const profile = 'arcnexus';
  return {
    cwd,
    environments: [{ environmentId, cwd, runtimeWorkspaceRoots: [cwd] }],
    model,
    allowProviderModelFallback: false,
    ephemeral: true,
    approvalPolicy: 'never',
    permissions: profile,
    config: {
      default_permissions: profile,
      features: codexTrustFeatures,
      mcp_servers: { arcnexus: codexMcpBinding(tools) },
      permissions: {
        [profile]: {
          filesystem: { ':minimal': 'read', [cwd]: 'read' },
          network: { enabled: false },
        },
      },
      web_search: webSearch,
    },
  };
}

type CompletedTurn = z.output<typeof turnResult>;

/** Distinguish a terminal model overload from other provider failures. */
class ModelCapacityError extends Error {}

/** Write a provider or harness event and forward it to the retained journal. */
function writeObservation(activation: CodexActivation, event: unknown, decoder?: CodexEvents) {
  const record = JSON.stringify(event) + '\n';
  appendFileSync(activation.log, record);
  if (decoder) decoder.accept({ channel: 'stdout', text: record });
  else activation.tools.observe?.({ kind: 'event', event });
}

/** Keep per-turn state out of the shared account and cancel only the named thread and turn. */
class AppServerTurn {
  private readonly decoder;
  private turn?: string;
  private settled = false;
  private interrupting?: Promise<unknown>;
  private observationFailure?: unknown;
  private readonly early: AppServerNotification[] = [];
  private finish!: (turn: CompletedTurn) => void;
  private fail!: (error: unknown) => void;
  private readonly completed = new Promise<CompletedTurn>((resolve, reject) => {
    this.finish = resolve;
    this.fail = reject;
  });

  /** Create a decoder dedicated to this turn's retained observation path. */
  constructor(
    private readonly server: AppServerPort,
    private readonly threadId: string,
    private readonly activation: CodexActivation,
    private readonly events: AppServerEvents,
  ) {
    this.decoder = new CodexEvents(activation.log, activation.tools.observe);
    void this.completed.catch(() => {});
  }

  /** Run a single turn and stop it before releasing activity tools or evidence. */
  async run(input: string) {
    const { signal, log } = this.activation;
    signal.throwIfAborted();
    appendFileSync(log, '', { mode: 0o600 });
    const unsubscribe = this.server.subscribe(
      this.threadId,
      (event) => this.observe(event),
      this.fail,
    );
    const interrupt = () => this.interrupt();
    try {
      await this.start(input);
      signal.addEventListener('abort', interrupt, { once: true });
      if (signal.aborted) interrupt();
      const result = await this.completed;
      this.settled = true;
      signal.throwIfAborted();
      return this.answer(result);
    } finally {
      signal.removeEventListener('abort', interrupt);
      interrupt();
      await this.interrupting;
      unsubscribe();
    }
  }

  /** Pin the new turn and replay observations emitted before the start reply. */
  private async start(input: string) {
    const { options } = this.activation.view.request;
    const { turn } = z.object({ turn: identity }).parse(
      await this.server.request('turn/start', {
        threadId: this.threadId,
        input: [{ type: 'text', text: input, text_elements: [] }],
        effort: options.modelReasoningEffort,
        outputSchema: options.outputSchema,
      }),
    );
    this.turn = turn.id;
    for (const event of this.early.splice(0)) this.observe(event);
  }

  /** Apply early or interleaved notices only after checking their turn identity. */
  private observe(event: AppServerNotification) {
    try {
      if (!this.turn && (event.params.turnId || event.method === 'turn/completed'))
        this.early.push(event);
      else this.receive(event);
    } catch (error) {
      this.observationFailure ??= error;
      this.interrupt();
    }
  }

  /** Interrupt at most once, even if both cancellation and observation failure request it. */
  private interrupt() {
    if (this.turn && !this.settled)
      this.interrupting ??= this.server
        .request('turn/interrupt', { threadId: this.threadId, turnId: this.turn })
        .catch((error: unknown) => {
          this.observationFailure ??= error;
        });
  }

  /** Write provider evidence before reporting a result or forwarding its normalized event. */
  private receive(event: AppServerNotification) {
    if (event.params.threadId !== this.threadId) return;
    if (event.params.turnId && event.params.turnId !== this.turn) return;
    const completed =
      event.method === 'turn/completed' ? turnResult.parse(event.params.turn) : undefined;
    if (completed && completed.id !== this.turn) return;
    try {
      this.record(event);
    } finally {
      if (completed) this.finish(completed);
    }
  }

  /** Preserve the native frame even if its normalized schema changes. */
  private record(event: AppServerNotification) {
    let normalized;
    try {
      normalized = this.events.event(event);
    } catch (error) {
      appendFileSync(this.activation.log, JSON.stringify(event) + '\n');
      throw error;
    }
    writeObservation(this.activation, normalized, this.decoder);
  }

  /** Fail closed after terminal cleanup when evidence or native execution failed. */
  private answer(result: CompletedTurn) {
    if (this.observationFailure !== undefined) throw this.observationFailure;
    const capacity = modelCapacityFailure(result);
    if (capacity !== undefined) throw new ModelCapacityError(capacity);
    if (result.status !== 'completed')
      throw new Error(
        result.error?.message ?? `Codex turn ${result.status}; evidence: ${this.activation.log}`,
      );
    return this.decoder.answer();
  }
}

declare module 'cordis' {
  interface Context {
    codexHarness: CodexHarness;
  }
}

/** Install the App Server adapter only in a trusted host with a qualified, assigned environment. */
export function appServerHarnessPlugin(
  server: AppServerPort,
  environment: string,
  mcpSocketDirectory?: string,
) {
  return {
    apply(context: Context) {
      context.provide(
        'codexHarness',
        new AppServerHarness(
          server,
          environment,
          mcpSocketDirectory,
          capacityBackoffDelay(process.env[appServerCapacityBackoff]),
        ),
      );
    },
  };
}
