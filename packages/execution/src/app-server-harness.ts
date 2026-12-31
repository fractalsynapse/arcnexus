import { AgentActivityHold } from '../../agent/src/index.js';
import type { AgentAdmission } from '../../coordination/src/index.js';
import type { Context } from 'cordis';
import { appendFileSync } from 'node:fs';
import { posix } from 'node:path';
import { z } from 'zod';
import { activityBinding } from './correction-turns.js';
import { CodexEvents } from './codex-events.js';
import { AppServerEvents, turnResult, type AppServerNotification } from './app-server-events.js';
import {
  codexMcpBinding,
  codexTrustFeatures,
  type CodexActivation,
  type CodexHarness,
  type CodexConversation,
} from './codex-harness.js';

export type { AppServerNotification } from './app-server-events.js';

/** Retain a provider's terminal refusal independently of transport and validation failures. */
export class ProviderRefusal extends Error {
  readonly name = 'ProviderRefusal';

  /** Identify the exact refused turn without copying its prompt into diagnostic summaries. */
  constructor(
    message: string,
    readonly turn: string,
    readonly activation: string,
  ) {
    super(message);
  }
}

export interface AppServerPort {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  subscribe(
    thread: string,
    notify: (event: AppServerNotification) => void,
    failure: (error: unknown) => void,
  ): () => void;
}

const identity = z.object({ id: z.string().min(1) });

export const appServerThreadIdentity = z.object({ thread: identity, model: z.string().nullish() });

/** Bind every activation to the exact credential-free environment selected by the trusted launcher. */
export class AppServerHarness implements CodexHarness {
  /** Share only the project-bound capacity stream with the dispatcher. */
  get agentLimits() {
    return this.admission?.limits;
  }

  /** Bind activations to the environment admitted by the trusted launcher. */
  constructor(
    private readonly server: AppServerPort,
    private readonly environmentId: string,
    readonly mcpSocketDirectory?: string,
    private readonly admission?: AgentAdmission,
  ) {
    if (!environmentId) throw new Error('An explicit App Server worker environment is required');
  }

  /** Unscoped activations retain the one-turn lifecycle. */
  async activate(activation: CodexActivation) {
    const conversation = this.conversation();
    try {
      return await conversation.activate(activation);
    } finally {
      await conversation.close();
    }
  }

  /** Retain a scoped relay over compatible turns and recover the native milestone when needed. */
  conversation(relay = false): CodexConversation {
    let current: Awaited<ReturnType<typeof this.startThread>> | undefined;
    let binding: string | undefined;
    let closed = false;
    const history: { ordinal: number; previousModel?: string } = { ordinal: 0 };
    const events = new AppServerEvents();
    return {
      activate: async (activation) => {
        activation.signal.throwIfAborted();
        const key = conversationKey(activation, relay);
        if (closed || (binding && binding !== key))
          throw new Error('The correction is outside the active conversation binding');
        binding = key;
        recordStderr(activation);
        return this.admit(activation.signal, async (signal) => {
          const turn = { ...activation, signal };
          current ??= await this.startThread(turn, events);
          const confirm = this.confirmTurn(turn, current, history);
          return new AppServerTurn(this.server, current.thread.id, turn, events, confirm).run();
        });
      },
      close: async () => {
        closed = true;
        if (!current) return;
        const threadId = current.thread.id;
        current = undefined;
        await this.server.request('thread/unsubscribe', { threadId });
      },
    };
  }

  /** Limit hosted inference independently of the lifetime of its conversation. */
  private admit<T>(signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
    return this.admission ? this.admission.run(signal, work) : work(signal);
  }

  /** Verify the Launcher readback on each managed turn, even when only the effort changes. */
  private confirmTurn(
    activation: CodexActivation,
    { thread, model }: z.output<typeof appServerThreadIdentity>,
    history: { ordinal: number; previousModel?: string },
  ) {
    if (
      !this.mcpSocketDirectory ||
      (!history.ordinal && model !== activation.view.request.options.model)
    )
      this.verifyModel(activation, thread.id, model);
    if (!this.mcpSocketDirectory) return;
    return (actual?: string) => {
      history.ordinal++;
      this.verifyModel(activation, thread.id, actual, history);
      history.previousModel = actual;
    };
  }

  /** Preserve the provider response even when the selected model is unavailable. */
  private verifyModel(
    activation: CodexActivation,
    threadId: string,
    model?: string | null,
    turn?: { previousModel?: string; ordinal: number },
  ) {
    const requested = activation.view.request.options.model;
    const event = { type: 'thread.model', requested, model: model ?? null, threadId, ...turn };
    appendFileSync(activation.log, JSON.stringify(event) + '\n', { mode: 0o600 });
    activation.tools.observe?.({ kind: 'event', event });
    if (model !== requested)
      throw new Error(
        `App Server model mismatch: requested ${requested}, received ${model ?? 'no identity'}`,
      );
  }

  /** Apply the captured model, explicit remote workspace and only the activity's bound tools. */
  private async startThread(
    { view, tools, continuity, log, signal }: CodexActivation,
    events: AppServerEvents,
  ) {
    const { options } = view.request;
    const cwd = options.workingDirectory;
    if (!posix.isAbsolute(cwd)) throw new Error('App Server requires an absolute worker path');
    const binding = appServerThreadParameters(
      this.environmentId,
      cwd,
      options.model,
      options.webSearchMode,
      tools.url,
    );
    if (!this.admission || !continuity)
      return appServerThreadIdentity.parse(await this.server.request('thread/start', binding));
    if (continuity.expected) events.resume(continuity.previous);
    return this.resume(binding, continuity, signal, log);
  }

  /** Journal the exact native identity before the first or resumed turn. */
  private async resume(
    binding: ReturnType<typeof appServerThreadParameters>,
    continuity: NonNullable<CodexActivation['continuity']>,
    signal: AbortSignal,
    log: string,
  ) {
    const { key, expected, bind } = continuity;
    try {
      const result = appServerThreadIdentity.parse(
        await this.server.request('thread/start', {
          ...binding,
          ephemeral: false,
          continuity: { key, expected },
        }),
      );
      try {
        if (expected && result.thread.id !== expected)
          throw Error('Original native thread unavailable');
        bind(result.thread.id);
        return result;
      } catch (error) {
        await this.server.request('thread/unsubscribe', { threadId: result.thread.id });
        throw error;
      }
    } catch (error) {
      signal.throwIfAborted();
      const reason = 'Milestone conversation held: ' + (error as Error).message;
      throw new AgentActivityHold(reason, [log]);
    }
  }
}

function conversationKey({ view, tools, continuity }: CodexActivation, relay: boolean) {
  return JSON.stringify([activityBinding(view, relay), tools.url, continuity?.key]);
}

function recordStderr(activation: CodexActivation) {
  if (activation.tools.stderr)
    appendFileSync(
      activation.tools.stderr,
      'Unavailable: App Server does not expose per-activation process stderr.\n',
      { mode: 0o600 },
    );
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
    private readonly confirm?: (model: string | undefined) => void,
  ) {
    this.decoder = new CodexEvents(activation.log, activation.tools.observe);
    void this.completed.catch(() => {});
  }

  /** Run a single turn and stop it before releasing activity tools or evidence. */
  async run() {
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
      await this.start();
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
  private async start() {
    const { input, options } = this.activation.view.request;
    const { turn, model } = z.object({ turn: identity, model: z.string().optional() }).parse(
      await this.server.request('turn/start', {
        threadId: this.threadId,
        input: [{ type: 'text', text: input, text_elements: [] }],
        ...(this.confirm && { model: options.model }),
        effort: options.modelReasoningEffort,
        ...(options.outputSchema && { outputSchema: options.outputSchema }),
      }),
    );
    this.turn = turn.id;
    this.confirm?.(model);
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
      const reported =
        event.method === 'model/rerouted'
          ? event.params.toModel
          : event.method === 'thread/settings/updated'
            ? (event.params.threadSettings as { model?: string })?.model
            : undefined;
      if (reported !== undefined && reported !== this.activation.view.request.options.model)
        throw new Error('App Server model mismatch during turn: ' + String(reported));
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
    const record = JSON.stringify(normalized) + '\n';
    appendFileSync(this.activation.log, record);
    this.decoder.accept({ channel: 'stdout', text: record });
  }

  /** Fail closed after terminal cleanup when evidence or native execution failed. */
  private answer(result: CompletedTurn) {
    if (this.observationFailure !== undefined) throw this.observationFailure;
    const message = result.error?.message;
    if (
      result.status === 'failed' &&
      message &&
      /^Invalid prompt: your prompt was flagged as potentially violating our usage policy\./i.test(
        message,
      )
    )
      throw new ProviderRefusal(message, result.id, this.activation.log);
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
  admission?: AgentAdmission,
) {
  return {
    apply(context: Context) {
      context.provide(
        'codexHarness',
        new AppServerHarness(server, environment, mcpSocketDirectory, admission),
      );
    },
  };
}
