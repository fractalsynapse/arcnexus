import assert from 'node:assert/strict';

/** Test-local shape of the intended independently replaceable FIFO transport. */
export interface YieldTransport {
  readonly signal: AbortSignal;
  readonly exited: Promise<void>;
  request(request: any): any;
  requestAsync(request: any, signal: AbortSignal): Promise<any>;
  invalidate(error: Error): never;
  terminate(): void;
  close(): void;
}

/** Decorates the real peer without replacing SQL execution or exit observation. */
export class YieldTransportControl {
  private peer?: YieldTransport;
  private readonly peers: YieldTransport[] = [];
  private mode?: 'delivered' | 'withheld' | 'observe';
  private reached!: () => void;
  readonly intercepted = new Promise<void>((resolve) => {
    this.reached = resolve;
  });
  requested = 0;
  delivered = 0;

  /** Capture each actual transport; round setup may create additional sessions. */
  readonly decorate = (peer: YieldTransport): YieldTransport => {
    this.peers.push(peer);
    return {
      signal: peer.signal,
      exited: peer.exited,
      request: (request) => peer.request(request),
      requestAsync: (request, signal) => this.transmit(peer, request, signal),
      invalidate: (error) => peer.invalidate(error),
      terminate: () => peer.terminate(),
      close: () => peer.close(),
    };
  };

  /** Arm only after public admission, round capture and child completion. */
  arm(mode: 'delivered' | 'withheld' | 'observe') {
    this.peer = this.peers.find((peer) => !peer.signal.aborted);
    assert(this.peer, 'Hosted composition must expose its actual FIFO transport decorator');
    this.requested = 0;
    this.delivered = 0;
    this.mode = mode;
  }

  /** Require the requested delivery window without permitting later forwarding. */
  assertDelivery(mode: 'delivered' | 'withheld') {
    assert.equal(this.requested, 1);
    assert.equal(this.delivered, mode === 'delivered' ? 1 : 0);
  }

  /** Observe actual local child exit independently from PostgreSQL settlement. */
  async exited() {
    assert(this.peer, 'The owned peer must have been captured');
    await this.peer.exited;
  }

  /** Count separate COMMIT requests and suppress only the selected commit window. */
  private async transmit(peer: YieldTransport, request: any, signal: AbortSignal) {
    if (
      (!this.mode || this.mode === 'observe') &&
      request.kind === 'query' &&
      request.sql.trim().toUpperCase() === 'COMMIT'
    )
      this.requested++;
    if (
      !this.mode ||
      this.mode === 'observe' ||
      request.kind !== 'query' ||
      request.sql.trim().toUpperCase() !== 'COMMIT'
    )
      return peer.requestAsync(request, signal);
    this.requested++;
    if (this.mode === 'delivered') {
      await peer.requestAsync(request, signal);
      this.delivered++;
    }
    this.reached();
    await aborted(signal);
    throw new Error('Controlled COMMIT response loss');
  }
}

/** Settle from invalidation without forwarding a withheld request or inventing a reply. */
async function aborted(signal: AbortSignal) {
  if (signal.aborted) return;
  await new Promise<void>((resolve) =>
    signal.addEventListener('abort', () => resolve(), { once: true }),
  );
}
