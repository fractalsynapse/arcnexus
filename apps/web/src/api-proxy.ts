import {
  request as http,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { request as https } from 'node:https';
import { gatewayConnected, gatewayUnavailable, retryableGatewayStatus } from './gateway-status.js';
import {
  acceptsServerEvents,
  eventTrace,
  eventTraceHeader,
} from '../../../packages/foundation/src/server-event-log.js';

type Trace = ReturnType<typeof eventTrace>;

/** Forward only same-origin API requests to the configured internal adapter. */
export function proxyApi(
  origin: URL,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  credential?: string,
) {
  const destination = gatewayTarget(origin, incoming.url!.slice('/api'.length));
  const send = destination.protocol === 'https:' ? https : http;
  const headers: IncomingHttpHeaders = { ...incoming.headers, host: destination.host };
  if (credential) headers.authorization = 'Bearer ' + credential;
  const trace = proxyTrace(incoming, destination);
  if (trace) headers[eventTraceHeader] = trace.id;
  const request = send(destination, { method: incoming.method, headers }, (response) =>
    forwardResponse(response, outgoing, Boolean(credential), trace),
  );
  if (trace) request.setSocketKeepAlive(true);
  request.on('error', (error) => {
    if (outgoing.destroyed) return;
    trace?.record('upstream-request-error', error);
    if (outgoing.headersSent) outgoing.destroy();
    else if (trace) retryStream(outgoing, trace);
    else outgoing.writeHead(502).end();
  });
  outgoing.once('close', () => {
    if (trace && !outgoing.writableEnded) trace.record('downstream-closed');
    request.destroy();
  });
  incoming.pipe(request);
}

function proxyTrace(incoming: IncomingMessage, destination: URL) {
  if (incoming.method === 'GET' && acceptsServerEvents(incoming.headers.accept)) {
    incoming.socket.setKeepAlive(true);
    return eventTrace('web', destination.pathname);
  }
}

function gatewayTarget(origin: URL, path: string) {
  const destination = new URL(origin);
  const index = path.indexOf('?');
  destination.pathname = index < 0 ? path : path.slice(0, index);
  destination.search = index < 0 ? '' : path.slice(index);
  return destination;
}

function forwardResponse(
  response: IncomingMessage,
  outgoing: ServerResponse,
  privateResponse: boolean,
  trace?: Trace,
) {
  const status = response.statusCode ?? 502;
  response.on('error', (error) => {
    if (!outgoing.destroyed) trace?.record('upstream-read-error', error);
    outgoing.destroy();
  });
  if (trace && retryableGatewayStatus(status)) {
    trace.record('upstream-retryable-status', undefined, status);
    response.resume();
    retryStream(outgoing, trace);
    return;
  }
  const headers = privateResponse
    ? { ...response.headers, 'cache-control': 'no-store' }
    : response.headers;
  const live = trace && status === 200 && acceptsServerEvents(response.headers['content-type']);
  if (live) delete headers['content-length'];
  trace?.record(live ? 'opened' : 'upstream-rejected', undefined, status);
  outgoing.writeHead(status, headers);
  if (live) outgoing.write(marker(gatewayConnected, trace.id));
  response.on('end', () => trace?.record('upstream-ended'));
  response.pipe(outgoing);
}

// EventSource retries after a valid SSE response ends, including when no upstream is available.
function retryStream(outgoing: ServerResponse, trace: Trace) {
  outgoing.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  outgoing.end(marker(gatewayUnavailable, trace.id));
}

function marker(event: string, id: string) {
  return 'event: ' + event + '\ndata: ' + id + '\n\n';
}
