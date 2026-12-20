import {
  projectFeedEvents,
  projectFeedPath,
  type ProjectFeedEvent,
} from '../../../../packages/foundation/src/project-events.js';
import { followGatewayEvents } from './gateway-events.js';
import type { GatewayClient } from './gateway-client.js';

type Listener = {
  kind: ProjectFeedEvent;
  connection(connected: boolean): void;
  receive(data: unknown): void;
};

/** Keep one upstream feed alive for all mounted consumers of the same project. */
export class ProjectEvents {
  private readonly feeds = new Map<string, ProjectFeed>();

  /** Use the same scoped gateway as the registered resource readers. */
  constructor(private readonly gateway: GatewayClient) {}

  /** Find the owning project and detach only this consumer when its view closes. */
  follow(path: string, signal: AbortSignal, listener: Listener) {
    const project = /^\/projects\/[^/]+(?=\/|$)/.exec(path)?.[0];
    if (!project || signal.aborted) return;
    let feed = this.feeds.get(project);
    if (!feed) {
      feed = new ProjectFeed(this.gateway, project + projectFeedPath);
      this.feeds.set(project, feed);
    }
    feed.listen(listener, signal, () => this.feeds.delete(project));
  }
}

/** Distribute a live snapshot without recreating the connection when panels change. */
class ProjectFeed {
  private readonly lifetime = new AbortController();
  private readonly listeners = new Set<Listener>();
  private readonly last = new Map<string, unknown>();
  private connected?: boolean;

  /** Start the project socket and fan out the named observations. */
  constructor(gateway: GatewayClient, path: string) {
    followGatewayEvents(gateway, path, {
      kind: projectFeedEvents,
      signal: this.lifetime.signal,
      connection: (connected) => {
        this.connected = connected;
        for (const subscriber of this.listeners) subscriber.connection(connected);
      },
      receive: (data, _id, kind) => {
        this.last.set(kind, data);
        for (const subscriber of this.listeners)
          if (subscriber.kind === kind) subscriber.receive(data);
      },
    });
  }

  /** Replay a retained snapshot and release the socket when the last consumer leaves. */
  listen(listener: Listener, signal: AbortSignal, release: () => void) {
    this.listeners.add(listener);
    if (this.connected !== undefined) listener.connection(this.connected);
    if (this.last.has(listener.kind)) listener.receive(this.last.get(listener.kind));
    signal.addEventListener(
      'abort',
      () => {
        this.listeners.delete(listener);
        if (this.listeners.size) return;
        this.lifetime.abort();
        release();
      },
      { once: true },
    );
  }
}
