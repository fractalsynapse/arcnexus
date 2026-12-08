import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  stackRequest,
  testStackSocketName,
} from '../../../packages/execution/src/test-stack-protocol.js';
import type { TestStackRuntime } from './test-stack-runtime.js';

/** Accept only the attached worker's private Host requests and serialize its Compose effects. */
export class TestStackBroker {
  private readonly lifetime = new AbortController();
  private readonly server = createServer(
    (request, response) => void this.respond(request, response),
  );
  private pending = Promise.resolve();
  private closing?: Promise<void>;

  /** Bind the only runtime affected by this broker. */
  constructor(private readonly runtime: TestStackRuntime) {}

  /** Reconcile stale task resources before a replacement Host can start using this lease. */
  async listen(control: string) {
    await this.releaseStack();
    await this.runtime.admit(this.lifetime.signal);
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        this.server.off('error', reject);
        resolve();
      };
      this.server.once('error', reject);
      this.server.listen(join(control, testStackSocketName), ready);
    });
  }

  /** Close the socket, abort in-flight effects, then dispose only this worker's stack. */
  close() {
    return (this.closing ??= this.dispose());
  }

  /** Await in-flight Docker effects before deleting their stack. */
  private async dispose() {
    this.lifetime.abort();
    this.server.close();
    this.server.closeAllConnections();
    await this.pending;
    await this.releaseStack();
  }

  /** Treat uncertain cleanup as a provider failure. */
  private async releaseStack() {
    const result = await this.runtime.stop();
    if (result.status !== 0) throw new Error('Compose cleanup failed:\n' + result.output);
  }

  /** Decode the wire command while holding receipt identity in the socket, not the request body. */
  private async respond(request: IncomingMessage, response: ServerResponse) {
    if (request.method !== 'POST' || request.url !== '/') {
      response.writeHead(404).end();
      return;
    }
    const signal = this.lifetime.signal;
    const disconnected = new AbortController();
    response.once('close', () => disconnected.abort());
    try {
      let body = '';
      request.setEncoding('utf8');
      for await (const data of request) body += data;
      const input = stackRequest.parse(JSON.parse(body));
      const cancellation = AbortSignal.any([signal, disconnected.signal]);
      const observing = this.pending.then(() => this.apply(input, cancellation));
      this.pending = observing.then(
        () => {},
        () => {},
      );
      const result = await observing;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      if (!response.headersSent) response.writeHead(400);
      response.end(String(error));
    }
  }

  /** A disconnected command may still be running in Docker. Stop its containers before reuse. */
  private async apply(input: ReturnType<typeof stackRequest.parse>, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      return await this.runtime.apply(input, signal);
    } catch (error) {
      if (signal.aborted) await this.releaseStack();
      return { status: null, output: '', diagnostic: String(error) };
    }
  }
}
