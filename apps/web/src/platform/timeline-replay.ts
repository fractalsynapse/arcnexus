import type { TimelineSnapshot } from './browser-platform.js';
import { retryableGatewayStatus } from '../gateway-status.js';
import { GatewayFailure, type GatewayClient } from './gateway-client.js';
import { followTimeline, type TimelineFrame } from './timeline-stream.js';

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
  const replay = new JournalReplay(gateway, path, signal, snapshot, receive, connection);
  const subscribed = gateway.followProject(path, signal, {
    kind: 'journal',
    connection: replay.projectConnection,
    receive: replay.refresh,
  });
  if (subscribed) replay.refresh();
  return subscribed;
}

/** Retain the scoped replay cursor while coalescing writes arriving during a read. */
class JournalReplay {
  private pending = false;
  private changed = false;
  private recovery?: AbortController;

  /** Inject the mounted execution and its last applied journal position. */
  constructor(
    private readonly gateway: GatewayClient,
    private readonly path: string,
    private readonly signal: AbortSignal,
    private readonly snapshot: TimelineSnapshot,
    private readonly receive: (frames: TimelineFrame[]) => void,
    private readonly connection: (connected: boolean) => void,
  ) {}

  projectConnection = (connected: boolean) => {
    if (!this.recovery) this.connection(connected);
  };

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
      if (batch.through) this.advance(batch.through.sequence, encodeCursor(batch.through));
      this.recovery?.abort();
      this.recovery = undefined;
      this.receive(batch.events);
    } catch (error) {
      if (this.signal.aborted) return;
      console.warn('Execution replay unavailable', {
        name: error instanceof Error ? error.name : undefined,
      });
      if (!(error instanceof GatewayFailure) || retryableGatewayStatus(error.status))
        this.recover();
      else this.connection(false);
    }
  }

  /** Use the scoped stream's native retry until REST can resume from the applied cursor. */
  private recover() {
    if (this.recovery) return;
    this.connection(false);
    this.recovery = new AbortController();
    followTimeline(
      this.gateway,
      this.path,
      AbortSignal.any([this.signal, this.recovery.signal]),
      () => this.snapshot.cursor,
      this.connection,
      ({ id, frame }) => {
        if (!this.advance(frame.sequence, id)) return;
        this.receive([frame]);
        this.refresh();
      },
    );
  }

  /** Discard replay cursors older than frames already delivered by either transport. */
  private advance(sequence: string, cursor: string) {
    const last = this.snapshot.frames.at(-1)?.sequence;
    if (last && BigInt(sequence) < BigInt(last)) return false;
    this.snapshot.cursor = cursor;
    return true;
  }
}

function encodeCursor(cursor: Cursor) {
  return btoa(JSON.stringify(cursor)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
