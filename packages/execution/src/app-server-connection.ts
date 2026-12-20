import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import { appServerNotification, type AppServerNotification } from './app-server-events.js';
import type { AppServerPort } from './app-server-harness.js';

const envelope = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

type Subscriber = {
  notify(event: AppServerNotification): void;
  fail(error: unknown): void;
};

type Request = { resolve(result: unknown): void; reject(error: unknown): void };

/** Multiplex trusted App Server stdio while routing activity observations to their one thread. */
export class AppServerConnection implements AppServerPort {
  private readonly lifetime = new AbortController();
  private readonly requests = new Map<number, Request>();
  private readonly threads = new Map<string, Subscriber>();
  private readonly observers = new Set<(method: string, params: unknown) => void>();
  private sequence = 0;
  private failure?: Error;

  /** Own the response reader and settle every consumer when its transport closes. */
  constructor(
    input: Readable,
    private readonly output: Writable,
  ) {
    const reader = createInterface({ input, crlfDelay: Infinity });
    reader.on('line', (line) => this.receive(line));
    reader.once('close', () => this.close());
    input.on('error', (error) => this.close(error));
    output.on('error', (error) => this.close(error));
  }

  /** Negotiate experimental executor discovery before using any worker environment. */
  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'arcnexus', title: 'ArcNexus', version: '1' },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: 'initialized' });
  }

  /** Assign a private request ID without forwarding other replies to this caller. */
  request(method: string, params: Record<string, unknown>) {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.sequence;
    return new Promise<unknown>((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  /** Give only one invocation access to observations belonging to its thread. */
  subscribe(thread: string, notify: Subscriber['notify'], fail: Subscriber['fail']) {
    if (this.failure) throw this.failure;
    if (this.threads.has(thread))
      throw new Error('App Server thread observation already belongs to an activation');
    this.threads.set(thread, { notify, fail });
    return () => this.threads.delete(thread);
  }

  /** Account operations can stop on malformed protocol input even while stdio stays open. */
  get signal() {
    return this.lifetime.signal;
  }

  /** Observe managed-account notifications only in the trusted process that owns stdio. */
  observeSystem(notify: (method: string, params: unknown) => void) {
    this.observers.add(notify);
    return () => this.observers.delete(notify);
  }

  /** Fail active consumers promptly when the trusted transport is lost. */
  close(error = new Error('Codex App Server disconnected')) {
    if (this.failure) return;
    this.failure = error;
    this.lifetime.abort(error);
    for (const request of this.requests.values()) request.reject(error);
    for (const subscriber of this.threads.values()) subscriber.fail(error);
    this.requests.clear();
    this.threads.clear();
    this.observers.clear();
  }

  /** Frame one protocol message over the private stdio link. */
  private write(message: unknown) {
    this.output.write(JSON.stringify(message) + '\n');
  }

  /** Route responses, thread notifications and managed-account events separately. */
  private receive(line: string) {
    if (!line || this.failure) return;
    let result: z.output<typeof envelope>;
    try {
      result = envelope.parse(JSON.parse(line));
    } catch {
      this.close(new Error('Codex App Server returned an invalid protocol frame'));
      return;
    }
    const { id, method, error } = result;
    if (id !== undefined && method) {
      this.rejectServerRequest(id);
      return;
    }
    if (typeof id === 'number') {
      const request = this.requests.get(id);
      this.requests.delete(id);
      if (error) request?.reject(new Error(error.message));
      else request?.resolve(result.result);
      return;
    }
    const notification = appServerNotification.safeParse(result);
    if (notification.success)
      this.threads.get(notification.data.params.threadId)?.notify(notification.data);
    else if (method) for (const observer of this.observers) observer(method, result.params);
  }

  /** Suppress approvals and client-side credential exchange on the managed-account path. */
  private rejectServerRequest(id: string | number) {
    this.write({ id, error: { code: -32601, message: 'Unsupported ArcNexus App Server request' } });
  }
}
