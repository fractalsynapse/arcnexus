import { addAbortListener } from 'node:events';
import type { Socket } from 'node:net';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  appServerThreadParameters,
  modelCapacityFailure,
  type AppServerConnection,
} from '../../../packages/execution/src/app-server.js';
import { relayManagedTools } from './managed-tool-relay.js';

const call = z.strictObject({ id: z.int().positive(), method: z.string(), params: z.unknown() });
const identity = z.object({ id: z.string().min(1) });
const completedTurn = z.object({ turn: z.looseObject({ id: z.string().min(1) }) });
const threadStart = z.object({
  cwd: z.string(),
  model: z.string().min(1),
  config: z.object({
    web_search: z.enum(['disabled', 'cached', 'live']),
    mcp_servers: z.object({ arcnexus: z.object({ url: z.string() }) }),
  }),
});
const thread = z.strictObject({ threadId: z.string() });
const interrupt = thread.extend({ turnId: z.string() });
const turnStart = thread.extend({
  input: z.array(
    z.strictObject({
      type: z.literal('text'),
      text: z.string(),
      text_elements: z.array(z.never()),
    }),
  ),
  effort: z.string(),
  outputSchema: z.unknown().optional(),
});

interface WorkspaceScope {
  root: string;
  storage: string;
}

interface WorkerScope extends WorkspaceScope {
  environment: string;
  tools: string;
}

/** Validate the small input that can affect the launcher-owned thread. */
export function workerThreadInput(value: unknown, { root, storage }: WorkspaceScope) {
  const { cwd, model, config } = threadStart.parse(value);
  const relative = posix.relative(storage, cwd);
  const materialized = /^[a-f0-9]{64}\/runs\/\d+\/(?:worktree|measure-worktree|discovery-[\w-]+)$/;
  if (cwd !== root && (posix.normalize(cwd) !== cwd || !materialized.test(relative)))
    throw new Error('Managed Codex activity is outside its assigned workspace');
  const endpoint = new URL(config.mcp_servers.arcnexus.url);
  if (endpoint.href !== 'http://127.0.0.1' + endpoint.pathname)
    throw new Error('Managed Codex tools require a scoped local capability');
  z.uuid().parse(endpoint.pathname.slice(1));
  return { cwd, model, toolPath: endpoint.pathname, webSearch: config.web_search };
}

/** Give one Host socket one remote workspace, with no account or environment RPC. */
export class ManagedWorkerSession {
  private active?: {
    id: string;
    relay: Awaited<ReturnType<typeof relayManagedTools>>;
    detach: () => void;
    turn?: string;
    terminal: AbortController;
    capacityFailed?: boolean;
    starting?: Map<string, boolean>;
    settings?: Pick<z.output<typeof turnStart>, 'effort' | 'outputSchema'>;
  };
  private pending?: Promise<void>;
  private closing?: Promise<void>;

  /** Route only the worker protocol; retain the native account connection in the launcher. */
  constructor(
    private readonly socket: Socket,
    private readonly server: AppServerConnection,
    private readonly scope: WorkerScope,
    private readonly ready: Promise<void>,
  ) {
    const reader = createInterface({ input: socket, crlfDelay: Infinity });
    reader.on('line', (line) => this.receive(line));
    socket.once('close', () => {
      void this.close();
    });
    socket.on('error', () => socket.destroy());
  }

  /** Drain any in-flight identity binding before interrupting this worker's own turn. */
  close() {
    return (this.closing ??= this.shutdown());
  }

  /** Wait for the worker's receipt-bound lifecycle to end before releasing relay paths. */
  private async shutdown() {
    this.socket.destroy();
    await this.pending;
    const active = this.active;
    if (!active) return;
    await this.stopTurn(active);
    await this.dispose(active).catch(() => {});
  }

  /** Keep the worker's tool relay attached until its interruption is terminal. */
  private async stopTurn(active: NonNullable<ManagedWorkerSession['active']>) {
    if (!active.turn || active.terminal.signal.aborted || this.server.signal.aborted) return;
    await this.interruptTurn({ threadId: active.id, turnId: active.turn }).catch(() => {});
    const waiting = AbortSignal.any([active.terminal.signal, this.server.signal]);
    if (waiting.aborted) return;
    await new Promise<void>((resolve) => addAbortListener(waiting, () => resolve()));
  }

  /** Serialize identity changes on one connection. Native events use the other direction. */
  private receive(line: string) {
    if (this.closing) return;
    const prior = this.pending;
    this.pending = (async () => {
      await prior;
      if (!this.closing) await this.answer(line);
    })();
  }

  /** Return a protocol error without revealing the control connection or any account state. */
  private async answer(line: string) {
    let request;
    try {
      request = call.parse(JSON.parse(line));
    } catch {
      this.socket.destroy();
      return;
    }
    try {
      const result = await this.dispatch(request.method, request.params);
      this.send({ id: request.id, result });
    } catch (error) {
      this.send({ id: request.id, error: { code: -32602, message: (error as Error).message } });
    }
  }

  /** Handle the small fixed set of receipt operations and refuse every other RPC locally. */
  private dispatch(method: string, params: unknown) {
    switch (method) {
      case 'worker/ready':
        return this.verifyExecutor();
      case 'thread/start':
        return this.openThread(params);
      case 'turn/start':
        return this.beginTurn(params);
      case 'turn/interrupt':
        return this.interruptTurn(params);
      case 'thread/unsubscribe':
        return this.dispose(this.requireThread(thread.parse(params).threadId));
      default:
        throw new Error('Managed workers cannot call ' + method);
    }
  }

  /** Verify the worker's actual remote executor before its Host admits a command. */
  private async verifyExecutor() {
    await this.ready;
    const info = await this.server.request('environment/info', {
      environmentId: this.scope.environment,
    });
    const { cwd } = z.object({ cwd: z.string() }).parse(info);
    if (cwd !== pathToFileURL(this.scope.root).href)
      throw new Error('The managed executor did not report its assigned checkout');
    return {};
  }

  /** Bind the activity's tools and force Codex to use exactly this worker's environment. */
  private async openThread(params: unknown) {
    await this.ready;
    if (this.active) throw new Error('The worker already owns an active thread');
    const { cwd, model, toolPath, webSearch } = workerThreadInput(params, this.scope);
    const relay = await relayManagedTools(this.scope.tools, toolPath);
    try {
      const binding = appServerThreadParameters(
        this.scope.environment,
        cwd,
        model,
        webSearch,
        relay.url,
      );
      const result = z
        .object({ thread: identity })
        .parse(await this.server.request('thread/start', binding));
      const id = result.thread.id;
      const detach = this.server.subscribe(
        id,
        (event) => this.observe(event),
        () => this.socket.destroy(),
      );
      this.active = { id, relay, detach, terminal: new AbortController() };
      return result;
    } catch (error) {
      relay.close();
      throw error;
    }
  }

  /** Keep the assigned thread and its single current turn attached until it settles. */
  private async beginTurn(value: unknown) {
    const params = turnStart.parse(value);
    const active = this.requireThread(params.threadId);
    const settings = { effort: params.effort, outputSchema: params.outputSchema };
    if (active.turn && !active.capacityFailed)
      throw new Error('A continuation requires a terminal model capacity refusal');
    if (active.settings && !isDeepStrictEqual(settings, active.settings))
      throw new Error('A continuation must keep the original turn settings');
    const early = (active.starting = new Map<string, boolean>());
    try {
      const result = z
        .object({ turn: identity })
        .parse(await this.server.request('turn/start', params));
      active.turn = result.turn.id;
      active.settings = settings;
      active.capacityFailed = false;
      active.terminal = new AbortController();
      const completed = early.get(active.turn);
      if (completed !== undefined) {
        active.capacityFailed = completed;
        active.terminal.abort();
      }
      return result;
    } finally {
      active.starting = undefined;
    }
  }

  /** Interrupt only the exact active turn pinned by App Server. */
  private interruptTurn(value: unknown) {
    const params = interrupt.parse(value);
    const active = this.requireThread(params.threadId);
    if (active.turn !== params.turnId) throw new Error('The turn is outside its worker binding');
    return this.server.request('turn/interrupt', params);
  }

  /** Keep observations in their original order and preserve the native provider payload. */
  private observe(event: { method: string; params: Record<string, unknown> }) {
    const active = this.active;
    if (event.method === 'turn/completed' && active) {
      const turn = completedTurn.safeParse(event.params);
      if (turn.success) {
        const { id } = turn.data.turn;
        const capacityFailed = modelCapacityFailure(turn.data.turn) !== undefined;
        if (active.starting) active.starting.set(id, capacityFailed);
        else if (active.turn === id && !active.terminal.signal.aborted) {
          active.capacityFailed = capacityFailed;
          active.terminal.abort();
        }
      }
    }
    this.send(event);
  }

  /** Verify that this private socket owns the addressed thread. */
  private requireThread(id: string) {
    if (!this.active || this.active.id !== id)
      throw new Error('The thread is outside its worker binding');
    return this.active;
  }

  /** Release only this thread and its activity-specific MCP relay. */
  private async dispose(active: NonNullable<ManagedWorkerSession['active']>) {
    if (active.turn && !active.terminal.signal.aborted && !this.server.signal.aborted)
      throw new Error('The managed worker turn is still active');
    try {
      return await this.server.request('thread/unsubscribe', { threadId: active.id });
    } finally {
      active.detach();
      active.relay.close();
      this.active = undefined;
    }
  }

  /** Forward allowed replies and notifications over the receipt-local socket. */
  private send(payload: unknown) {
    if (!this.socket.destroyed) this.socket.write(JSON.stringify(payload) + '\n');
  }
}
