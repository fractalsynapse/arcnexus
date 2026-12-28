import { addAbortListener } from 'node:events';
import type { Socket } from 'node:net';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  guestWorkspace,
  appServerThreadIdentity,
  appServerThreadParameters,
  type AppServerConnection,
} from '../../../packages/execution/src/app-server.js';
import { continuity, milestoneThread, type ThreadLineage } from './milestone-thread.js';
import { relayManagedTools } from './managed-tool-relay.js';

const call = z.strictObject({ id: z.int().positive(), method: z.string(), params: z.unknown() });
const identity = z.object({ id: z.string().min(1) });
const completedTurn = z.object({ turn: identity.extend({ status: z.string() }) });
const threadStart = z.object({
  continuity: continuity.optional(),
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
  model: z.string().min(1).optional(),
  outputSchema: z.unknown().optional(),
});

interface WorkspaceScope {
  root: string;
  storage: string;
}

interface WorkerScope extends WorkspaceScope {
  environment: string;
  lineage?: ThreadLineage;
  tools: string;
}

/** Validate the small input that can affect the launcher-owned thread. */
export function workerThreadInput(value: unknown, { root, storage }: WorkspaceScope) {
  const { cwd: requested, model, config, continuity } = threadStart.parse(value);
  // Bash sees a virtual mount. The executor must use its own verified checkout.
  const cwd = requested === guestWorkspace ? root : requested;
  const relative = posix.relative(storage, cwd);
  const materialized =
    /^[a-f0-9]{64}\/runs\/\d+\/(?:worktree|measure-worktree|milestone-[a-f0-9]{64}|discovery-[\w-]+)$/;
  if (
    cwd !== root &&
    (!posix.isAbsolute(cwd) || posix.normalize(cwd) !== cwd || !materialized.test(relative))
  )
    throw new Error('Managed Codex activity is outside its assigned workspace');
  const endpoint = new URL(config.mcp_servers.arcnexus.url);
  if (endpoint.href !== 'http://127.0.0.1' + endpoint.pathname)
    throw new Error('Managed Codex tools require a scoped local capability');
  z.uuid().parse(endpoint.pathname.slice(1));
  return { cwd, model, continuity, toolPath: endpoint.pathname, webSearch: config.web_search };
}

type WorkerThread = {
  toolPath: string;
  model: string;
  id: string;
  relay: Awaited<ReturnType<typeof relayManagedTools>>;
  detach: () => void;
  turn?: string;
  terminal: AbortController;
  completed?: string;
};

/** Give one Host socket one remote workspace, with no account or environment RPC. */
export class ManagedWorkerSession {
  private readonly threads = new Map<string, WorkerThread>();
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
    for (const active of this.threads.values()) {
      await this.stopTurn(active);
      await this.dispose(active).catch(() => {});
    }
  }

  /** Keep the worker's tool relay attached until its interruption is terminal. */
  private async stopTurn(active: WorkerThread) {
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
    const { cwd, model, toolPath, webSearch, continuity } = workerThreadInput(params, this.scope);
    this.requireIdle(toolPath);
    const relay = await relayManagedTools(this.scope.tools, toolPath);
    try {
      const binding = appServerThreadParameters(
        this.scope.environment,
        cwd,
        model,
        webSearch,
        relay.url,
      );
      const { result, release } = continuity
        ? await milestoneThread(this.server, binding, this.scope.lineage, continuity)
        : {
            result: appServerThreadIdentity.parse(
              await this.server.request('thread/start', binding),
            ),
            release: undefined,
          };
      this.attach(result.thread.id, model, toolPath, relay, release);
      return result;
    } catch (error) {
      relay.close();
      throw error;
    }
  }

  /** Release ownership of a durable thread only after the native session is detached. */
  private attach(
    id: string,
    model: string,
    toolPath: string,
    relay: WorkerThread['relay'],
    release?: () => void,
  ) {
    const detach = this.server.subscribe(
      id,
      (event) => this.observe(event),
      () => this.socket.destroy(),
    );
    this.threads.set(id, {
      toolPath,
      id,
      model,
      relay,
      detach: () => {
        detach();
        release?.();
      },
      terminal: new AbortController(),
    });
  }

  /** Prevent two active threads from sharing the same capability endpoint. */
  private requireIdle(toolPath: string) {
    for (const entry of this.threads.values())
      if (entry.toolPath === toolPath && entry.turn && !entry.terminal.signal.aborted)
        throw new Error('The worker already owns an active turn');
  }

  /** Read back native settings before allowing the requested inference. */
  private async configure(threadId: string, model: string, effort: string) {
    await this.server.request('thread/settings/update', { threadId, model, effort });
    const { thread } = z
      .object({
        thread: z.object({
          id: z.literal(threadId),
          model: z.string(),
          reasoningEffort: z.string(),
        }),
      })
      .parse(await this.server.request('thread/read', { threadId, includeTurns: false }));
    if (thread.model !== model || thread.reasoningEffort !== effort)
      throw new Error(
        `App Server model mismatch: requested ${model}/${effort}, received ${thread.model}/${thread.reasoningEffort}`,
      );
    return thread.model;
  }

  /** Keep the assigned thread and its single current turn attached until it settles. */
  private async beginTurn(value: unknown) {
    const params = turnStart.parse(value);
    const active = this.requireThread(params.threadId);
    this.requireIdle(active.toolPath);
    if (active.turn && active.completed !== active.turn)
      throw new Error('Only a completed turn can receive a correction');
    const model = await this.configure(active.id, params.model ?? active.model, params.effort);
    active.model = model;
    active.completed = undefined;
    active.turn = undefined;
    active.terminal = new AbortController();
    const result = z
      .object({ turn: identity })
      .parse(await this.server.request('turn/start', params));
    active.turn = result.turn.id;
    return { ...result, model };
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
    const active = this.threads.get(String(event.params.threadId));
    if (event.method === 'turn/completed' && active) {
      const turn = completedTurn.safeParse(event.params);
      if (turn.success && (!active.turn || active.turn === turn.data.turn.id)) {
        if (turn.data.turn.status === 'completed') active.completed = turn.data.turn.id;
        active.terminal.abort();
      }
    }
    this.send(event);
  }

  /** Verify that this private socket owns the addressed thread. */
  private requireThread(id: string) {
    const active = this.threads.get(id);
    if (!active) throw new Error('The thread is outside its worker binding');
    return active;
  }

  /** Release only this thread and its activity-specific MCP relay. */
  private async dispose(active: WorkerThread) {
    if (active.turn && !active.terminal.signal.aborted && !this.server.signal.aborted)
      throw new Error('The managed worker turn is still active');
    try {
      return await this.server.request('thread/unsubscribe', { threadId: active.id });
    } finally {
      active.detach();
      active.relay.close();
      this.threads.delete(active.id);
    }
  }

  /** Forward allowed replies and notifications over the receipt-local socket. */
  private send(payload: unknown) {
    if (!this.socket.destroyed) this.socket.write(JSON.stringify(payload) + '\n');
  }
}
