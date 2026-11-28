export type GatewayTransport = (path: string, request: RequestInit) => Promise<Response>;

type Pending = { controller: AbortController; value: Promise<unknown>; users: number };

const browserTransport: GatewayTransport = (path, request) => fetch('/api' + path, request);

/** Preserve HTTP status for callers that can recover from a refused request. */
export class GatewayFailure extends Error {
  /** Keep the gateway status and optionally an actionable input validation message. */
  constructor(
    readonly status: number,
    message?: string,
  ) {
    super(message ?? 'Gateway request failed (' + status + ')');
  }
}

async function rejection(response: Response) {
  if (response.status !== 422) return new GatewayFailure(response.status);
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return new GatewayFailure(
    response.status,
    typeof body?.error === 'string' ? body.error : undefined,
  );
}

/** Own the transport and shared in-flight reads for one browser composition. */
export class GatewayClient {
  private readonly reads = new Map<string, Pending>();
  private readonly projectEvents = new ProjectEvents(this);
  private hasProjectFeed = false;

  /** Take a scoped transport so the fixture and live gateway use the same client. */
  constructor(private readonly transport: GatewayTransport = browserTransport) {}

  /** Use the multiplexed feed when the operator gateway advertises it. */
  followProject(...args: Parameters<ProjectEvents['follow']>) {
    if (!this.hasProjectFeed) return false;
    this.projectEvents.follow(...args);
    return true;
  }

  /** Use native SSE recovery, seeding a remounted timeline with its last applied cursor. */
  eventSource(path: string, cursor?: string) {
    if (this.transport !== browserTransport) return;
    const address = new URL('/api' + path, window.location.href);
    if (cursor) address.searchParams.set('after', cursor);
    return new EventSource(address);
  }

  /** Apply the common gateway request and error handling. */
  async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (init.body) headers.set('Content-Type', 'application/json');
    const response = await this.transport(path, { ...init, headers, redirect: 'error' });
    if (!response.ok) throw await rejection(response);
    if (path === '/projects' && !init.method)
      this.hasProjectFeed = response.headers.get(projectFeedHeader) === 'true';
    return response;
  }

  /** Decode an independent scoped JSON resource. */
  async read<T>(path: string, init?: RequestInit) {
    return (await (await this.request(path, init)).json()) as T;
  }

  /** Keep a request alive until its last mounted consumer releases it. */
  share(path: string, key: string) {
    const request = this.reads.get(key) ?? this.start(path, key);
    request.users += 1;
    return {
      value: request.value,
      release: () => {
        request.users -= 1;
        if (request.users) return;
        if (this.reads.get(key) === request) this.reads.delete(key);
        request.controller.abort();
      },
    };
  }

  /** Drop a completed read so the next notice can request fresh data. */
  private start(path: string, key: string) {
    const controller = new AbortController();
    const value = this.read(path, { signal: controller.signal });
    const request = { controller, value, users: 0 };
    this.reads.set(key, request);
    const complete = () => {
      if (this.reads.get(key) === request) this.reads.delete(key);
    };
    void value.then(complete, complete);
    return request;
  }
}
import { projectFeedHeader } from '../../../../packages/foundation/src/project-events.js';
import { ProjectEvents } from './project-events.js';
