import type { LocalMcp } from './mcp.js';

/** Retain one activation's listener and database lease through completion or cancellation. */
export class ActivityEndpoint {
  private starting?: Promise<string>;
  private closing?: Promise<void>;
  private retiring?: Promise<void>;
  private readonly cancel = () => {
    void this.retire().catch(() => undefined);
    void this.close().catch(() => undefined);
  };

  /** Arm cancellation even if the caller has not started listening yet. */
  constructor(
    private readonly host: LocalMcp,
    private readonly signal: AbortSignal,
    private readonly lease?: { close(): Promise<void> },
  ) {
    signal.addEventListener('abort', this.cancel, { once: true });
  }

  /** Never rebind retired authority, even after a failed listen. */
  async start(directory?: string, path?: string) {
    if (this.closing || this.starting)
      throw new Error('Activity endpoint closed or already started');
    try {
      this.starting = this.host.start(directory, path);
      const url = await this.starting;
      this.signal.throwIfAborted();
      if (this.closing) throw new Error('Activity endpoint closed');
      return url;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  /** Share teardown and its outcome across abort, explicit close and startup failure. */
  close() {
    return (this.closing ??= this.shutdown());
  }

  /** Abort can interrupt an ordinary drain. Both paths await the same reader teardown. */
  private retire() {
    return (this.retiring ??= this.lease?.close() ?? Promise.resolve());
  }

  /** Drain accepted requests before releasing a healthy reader. */
  private async shutdown() {
    try {
      await this.starting?.catch(() => undefined);
      await this.host.close();
    } finally {
      this.signal.removeEventListener('abort', this.cancel);
      await this.retire();
    }
  }
}
