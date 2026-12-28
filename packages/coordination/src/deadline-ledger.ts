import type { JournalEvent } from './journal-types.js';

interface Span {
  start: number;
  end: number;
  label: string;
}
interface Entry {
  hostRuntime?: unknown;
  outcome?: unknown;
  nativeStarted?: { activation: string; component: string; activity: string; milestone?: string };
  nativeFinished?: { activation: string };
  hostTiming?: { phase: string; start: string; elapsedMs: number };
  contributionNode?: string;
}

/** Keep elapsed time separate from ownership, token charges and overlapping actor effort. */
export class DeadlineLedger {
  private readonly turns = new Map<string, Omit<Span, 'end'>>();
  private readonly spans: Span[] = [];
  private stopped?: number;

  /** Reconnect interleaved native turns by activation, never by adjacent journal entries. */
  observe(frame: JournalEvent) {
    const entry = frame.observation as Entry;
    if (!entry || !frame.timestamp) return;
    const at = Date.parse(frame.timestamp);
    if (entry.outcome && !frame.parent) this.stopped = at;
    if (entry.hostRuntime && this.stopped !== undefined) {
      this.spans.push({ label: 'recovery', start: this.stopped, end: at });
      this.stopped = undefined;
    }
    this.turn(entry, at);
    const timing = entry.hostTiming;
    if (timing && timing.phase !== 'milestone' && timing.phase !== 'activation') {
      const start = Date.parse(timing.start);
      this.spans.push({
        start,
        end: start + timing.elapsedMs,
        label: (entry.contributionNode ? entry.contributionNode + '/' : '') + timing.phase,
      });
    }
  }

  /** Partition the window at each edge. Concurrent activity consumes one wall interval. */
  window(start: number, end: number) {
    const edges = new Map<number, [string, number][]>();
    const edge = (at: number, label: string, change: number) => {
      const values = edges.get(at) ?? [];
      values.push([label, change]);
      edges.set(at, values);
    };
    for (const span of this.spans)
      if (span.start < end && span.end > start && span.end > span.start) {
        edge(Math.max(start, span.start), span.label, 1);
        edge(Math.min(end, span.end), span.label, -1);
      }
    const active = new Map<string, number>();
    const totals = new Map<string, number>();
    let at = start;
    edges.set(end, []);
    for (const [next, changes] of [...edges].sort(([a], [b]) => a - b)) {
      const key = [...active.keys()].sort().join(' + ') || 'unobserved';
      if (next > at) totals.set(key, (totals.get(key) ?? 0) + next - at);
      for (const [label, delta] of changes) {
        const count = (active.get(label) ?? 0) + delta;
        if (count) active.set(label, count);
        else active.delete(label);
      }
      at = next;
    }
    return Object.fromEntries(totals);
  }

  /** Match the settled activation with its retained start. */
  private turn(entry: Entry, at: number) {
    const turn = entry.nativeStarted;
    if (turn)
      this.turns.set(turn.activation, {
        start: at,
        label:
          turn.component === 'direction'
            ? 'director'
            : (turn.milestone ?? turn.component) + '/' + turn.activity,
      });
    const id = entry.nativeFinished?.activation;
    if (id) {
      const active = this.turns.get(id);
      if (active) this.spans.push({ ...active, end: at });
      this.turns.delete(id);
    }
  }
}
