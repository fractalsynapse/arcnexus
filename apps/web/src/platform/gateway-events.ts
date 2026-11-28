import { readServerEvents } from '../../../../packages/foundation/src/server-events.js';
import { gatewayConnected, gatewayUnavailable, retryableGatewayStatus } from '../gateway-status.js';
import { GatewayFailure, type GatewayClient } from './gateway-client.js';

interface EventStream {
  kind: string | readonly string[];
  cursor?: () => string | undefined;
  signal: AbortSignal;
  connection: (connected: boolean) => void;
  receive: (data: unknown, id: string | undefined, kind: string) => void;
}

/** Follow each scoped stream with native reconnection and a replay cursor. */
export function followGatewayEvents(gateway: GatewayClient, path: string, stream: EventStream) {
  if (stream.signal.aborted) return;
  const open = () => gateway.eventSource(path, stream.cursor?.());
  const source = open();
  if (source)
    followBrowserStream(source, open, stream, (fallback) =>
      readInjectedStream(gateway, path, fallback),
    );
  else followInjectedStream(gateway, path, stream);
}

function followBrowserStream(
  first: EventSource,
  open: () => EventSource | undefined,
  stream: EventStream,
  fetchStream: (stream: EventStream) => Promise<boolean>,
) {
  const { connection } = stream;
  let currentState: boolean | undefined;
  const connected = (active: boolean) => {
    if (active === currentState) return;
    currentState = active;
    connection(active);
  };
  new BrowserStream(open, { ...stream, connection: connected }, fetchStream).start(first);
}

/** Keep browser-managed recovery and replace terminal EventSources with a same-origin fetch. */
class BrowserStream {
  private source?: EventSource;
  private fallback = false;

  /** Use the same subscription and abort signal in both browser transports. */
  constructor(
    private readonly open: () => EventSource | undefined,
    private readonly stream: EventStream,
    private readonly fetchStream: (stream: EventStream) => Promise<boolean>,
  ) {}

  /** Follow the current source until its workspace unmounts. */
  start(first: EventSource) {
    this.bind(first);
    const { signal } = this.stream;
    signal.addEventListener('abort', () => this.source?.close(), { once: true });
    onBrowserResume(signal, () => {
      if (!this.fallback && this.source?.readyState !== EventSource.OPEN) this.reopen();
    });
  }

  /** Ignore events queued by an obsolete socket. */
  private bind(source: EventSource) {
    this.source = source;
    observeBrowserStream(
      source,
      this.stream,
      () => !this.stream.signal.aborted && this.source === source,
      () => {
        if (!navigator.onLine) this.stream.connection(false);
        if (source.readyState === EventSource.CLOSED) void this.repair();
      },
    );
  }

  /** Restore native retry after a temporary fetch stream ends. */
  private reopen() {
    if (this.stream.signal.aborted) return;
    const source = this.open();
    if (!source) return;
    this.source?.close();
    this.bind(source);
  }

  /** Recover a terminal browser stream even if no focus or visibility event follows. */
  private async repair() {
    if (this.fallback || !navigator.onLine) return;
    this.fallback = true;
    try {
      const received = await this.fetchStream(this.stream);
      if (received) this.reopen();
      else this.stream.connection(false);
    } catch (error) {
      if (this.stream.signal.aborted) return;
      this.stream.connection(false);
      if (
        navigator.onLine &&
        (!(error instanceof GatewayFailure) || retryableGatewayStatus(error.status))
      )
        this.reopen();
    } finally {
      this.fallback = false;
    }
  }
}

function observeBrowserStream(
  source: EventSource,
  { connection, kind, receive }: EventStream,
  current: () => boolean,
  failed: () => void,
) {
  let trace: string | undefined;
  for (const marker of [gatewayConnected, gatewayUnavailable]) {
    source.addEventListener(marker, (event: MessageEvent<string>) => {
      if (!current()) return;
      trace = event.data;
      connection(marker === gatewayConnected);
    });
  }
  source.addEventListener('error', () => {
    if (!current()) return;
    failed();
    reportDisconnect(source, kind, trace);
  });
  for (const name of kinds(kind))
    source.addEventListener(name, (event: MessageEvent<string>) => {
      if (!current()) return;
      connection(true);
      receive(JSON.parse(event.data) as unknown, event.lastEventId, name);
    });
}

function reportDisconnect(source: EventSource, kind: EventStream['kind'], trace?: string) {
  console.warn('Live stream disconnected', {
    kind,
    trace,
    readyState: source.readyState,
    online: navigator.onLine,
  });
}

function followInjectedStream(gateway: GatewayClient, path: string, stream: EventStream) {
  const { signal, connection } = stream;
  let reading = false;
  const open = () => {
    if (reading || signal.aborted) return;
    reading = true;
    const ended = () => {
      reading = false;
      if (!signal.aborted) connection(false);
    };
    void readInjectedStream(gateway, path, stream).then(ended, ended);
  };
  open();
  onBrowserResume(signal, open);
}

async function readInjectedStream(gateway: GatewayClient, path: string, stream: EventStream) {
  const { kind, signal, connection, receive } = stream;
  const cursor = stream.cursor?.();
  const headers = new Headers({ Accept: 'text/event-stream' });
  if (cursor) headers.set('Last-Event-ID', cursor);
  const response = await gateway.request(path, { headers, signal, cache: 'no-store' });
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream'))
    return false;
  await readServerEvents(response.body, (frame) => {
    const name = /^event: (.+)$/m.exec(frame)?.[1];
    if (signal.aborted || !name) return;
    if (name === gatewayConnected || name === gatewayUnavailable) {
      connection(name === gatewayConnected);
      return;
    }
    if (!kinds(kind).includes(name)) return;
    const data = /^data: (.+)$/m.exec(frame)?.[1];
    const id = /^id: (.+)$/m.exec(frame)?.[1];
    if (data) {
      connection(true);
      receive(JSON.parse(data) as unknown, id, name);
    }
  });
  return true;
}

function kinds(kind: EventStream['kind']) {
  return typeof kind === 'string' ? [kind] : kind;
}

function onBrowserResume(signal: AbortSignal, resume: () => void) {
  window.addEventListener('online', resume, { signal });
  window.addEventListener('pageshow', resume, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') resume();
    },
    { signal },
  );
}
