import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
/** Accept only the attached worker's private Host requests and serialize its provider effects. */
export abstract class WorkerBroker<T> {
  private readonly lifetime = new AbortController();
  private readonly server = createServer(
    (request, response) => void this.respond(request, response),
  );
  private pending = Promise.resolve();
  private closing?: Promise<void>;

  /** Pin a single protocol and private socket for the worker lifetime. */
  constructor(
    private socket: string,
    private schema: { parse(input: unknown): T },
  ) {}

  /** Admit trusted provider prerequisites. */
  protected abstract prepare(signal: AbortSignal): Promise<void>;

  /** Dispose resources on restart and shutdown. */
  protected abstract release(): Promise<void>;

  /** Perform a validated, serialized request. */
  protected abstract apply(
    input: T,
    signal: AbortSignal,
    progress: (frame: unknown) => void,
  ): Promise<unknown>;

  /** Reconcile stale task resources before a replacement Host can start using this lease. */
  async listen(control: string) {
    await this.release();
    await this.prepare(this.lifetime.signal);
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        this.server.off('error', reject);
        resolve();
      };
      this.server.once('error', reject);
      this.server.listen(join(control, this.socket), ready);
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
    await this.release();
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
      const input = this.schema.parse(await requestBody(request));
      const cancellation = AbortSignal.any([signal, disconnected.signal]);
      const observing = this.pending.then(() =>
        this.apply(input, cancellation, (frame) => sendProgress(response, frame)),
      );
      this.pending = observing.then(
        () => {},
        () => {},
      );
      const result = await observing;
      if (!response.headersSent) response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(result));
    } catch (error) {
      if (response.headersSent) return void response.destroy();
      response.writeHead(400);
      response.end(String(error));
    }
  }
}

/** A final unterminated JSON value is required to confirm an exit. */
function sendProgress(response: ServerResponse, frame: unknown) {
  if (response.destroyed || response.writableEnded) return;
  if (!response.headersSent) response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  response.write(JSON.stringify(frame) + '\n');
}

async function requestBody(request: IncomingMessage): Promise<unknown> {
  let body = '';
  request.setEncoding('utf8');
  for await (const data of request) body += data;
  return JSON.parse(body);
}
