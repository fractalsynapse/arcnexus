import type { TimelineSnapshot } from './browser-platform.js';
import type { GatewayClient } from './gateway-client.js';
import type { TimelineFrame } from './timeline-stream.js';

type Cursor = { project: string; execution: string; sequence: string };
type Replay = { events: TimelineFrame[]; through?: Cursor };

/** Replay on project notices and reconnection without opening a separate execution socket. */
export function followJournal(
  gateway: GatewayClient,
  path: string,
  signal: AbortSignal,
  snapshot: TimelineSnapshot,
  receive: (frames: TimelineFrame[]) => void,
  connection: (connected: boolean) => void,
) {
  const replay = new JournalReplay(gateway, path, signal, snapshot, receive);
  const subscribed = gateway.followProject(path, signal, {
    kind: 'journal',
    connection,
    receive: replay.refresh,
  });
  if (subscribed) replay.refresh();
  return subscribed;
}

/** Retain the scoped replay cursor while coalescing writes arriving during a read. */
class JournalReplay {
  private pending = false;
  private changed = false;

  /** Inject the mounted execution and its last applied journal position. */
  constructor(
    private readonly gateway: GatewayClient,
    private readonly path: string,
    private readonly signal: AbortSignal,
    private readonly snapshot: TimelineSnapshot,
    private readonly receive: (frames: TimelineFrame[]) => void,
  ) {}

  refresh = () => {
    if (this.signal.aborted) return;
    if (this.pending) {
      this.changed = true;
      return;
    }
    this.pending = true;
    void this.read().finally(() => {
      this.pending = false;
      if (!this.changed) return;
      this.changed = false;
      this.refresh();
    });
  };

  /** Advance the cursor only after the authorized replay completes. */
  private async read() {
    try {
      const address = this.snapshot.cursor
        ? this.path + '?after=' + encodeURIComponent(this.snapshot.cursor)
        : this.path;
      const batch = await this.gateway.read<Replay>(address, {
        signal: this.signal,
        cache: 'no-store',
      });
      if (this.signal.aborted) return;
      if (batch.through) this.snapshot.cursor = encodeCursor(batch.through);
      this.receive(batch.events);
    } catch (error) {
      if (!this.signal.aborted)
        console.warn('Execution replay unavailable', {
          name: error instanceof Error ? error.name : undefined,
        });
    }
  }
}

function encodeCursor(cursor: Cursor) {
  return btoa(JSON.stringify(cursor)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
