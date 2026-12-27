import { channel } from 'node:diagnostics_channel';
import type { JournalReader, JournalRow } from './journal-store.js';
import type { JournalEvent, RetainedRun } from './journal-types.js';

const historyReads = channel('arcnexus.host.history');

/** Keep independent append cursors for the current attempt and its complete logical task. */
export class JournalHistory {
  private timed = false;

  /** Avoid rescanning the complete journal to decide if a task needs milestone economics. */
  protected observeTiming(event: unknown) {
    if (!this.timed)
      this.timed = !!(event as { milestoneTiming?: unknown } | null)?.milestoneTiming;
  }

  /** Include a retained dispatch even when a worker fails before its first new activity. */
  get hasMilestoneTiming() {
    return (
      this.timed ||
      this.retained?.events.some(
        (e) => (e as { milestoneTiming?: unknown } | null)?.milestoneTiming,
      )
    );
  }

  private priorCommands?: unknown[];
  private indexed = 0;
  private readonly commands: JournalRow[] = [];
  private readonly streams: Record<'events' | 'timeline', JournalRow[]> = {
    events: [],
    timeline: [],
  };

  /** Limit every read to the admitted writer's existing connection and identities. */
  constructor(
    private readonly reader: JournalReader,
    readonly run: number,
    readonly taskID: string,
    readonly retained?: RetainedRun,
  ) {}

  /** Select a stream across attempts without repeatedly scanning unrelated command history. */
  observations(source: 'current' | 'all' | 'command') {
    const retained = source === 'current' ? undefined : this.retained?.events;
    if (source === 'command') {
      this.priorCommands ??= (retained ?? []).filter(
        (event) => event && typeof event === 'object' && Object.hasOwn(event, 'command'),
      );
      return [...this.priorCommands, ...this.events(source)];
    }
    return [...(retained ?? []), ...this.events()];
  }

  /** Expose retained observations in write order. */
  events(field?: 'command'): unknown[] {
    const rows = this.readStream(
      'events',
      'SELECT id, content FROM events WHERE run = ? AND id > ? ORDER BY id',
      this.run,
    );
    if (field) {
      for (; this.indexed < rows.length; this.indexed++) {
        const row = rows[this.indexed]!;
        const event: unknown = JSON.parse(String(row.content));
        if (event && typeof event === 'object' && Object.hasOwn(event, field))
          this.commands.push(row);
      }
    }
    return (field ? this.commands : rows).map(({ content }) => JSON.parse(String(content)));
  }

  /** Advance only this writer's append-only cursor. Decode fresh objects for each caller. */
  private readStream(name: 'events' | 'timeline', sql: string, scope: string | number) {
    const stream = this.streams[name];
    const start = performance.now();
    const delta = this.reader.prepare(sql).all(scope, String(stream.at(-1)?.id ?? 0));
    for (const row of delta) stream.push(row);
    if (historyReads.hasSubscribers)
      historyReads.publish({
        name,
        start,
        elapsedMs: performance.now() - start,
        rows: delta.length,
        total: stream.length,
      });
    return stream;
  }

  /** Render complete task history with durable identities, including honest unknown historical timestamps. */
  timeline(): JournalEvent[] {
    return this.readStream(
      'timeline',
      `
      SELECT events.id, events.run, runs.task_id, runs.goal_id, runs.parent_id,
        events.recorded_at, events.content
      FROM events JOIN runs ON events.run = runs.id
      WHERE runs.task_id = ? AND events.id > ? ORDER BY events.id
    `,
      this.taskID,
    ).map((row) => ({
      sequence: String(row.id),
      run: Number(row.run),
      taskID: String(row.task_id),
      goalID: String(row.goal_id),
      parent: row.parent_id === null ? undefined : Number(row.parent_id),
      timestamp: typeof row.recorded_at === 'string' ? row.recorded_at : null,
      observation: JSON.parse(String(row.content)) as unknown,
    }));
  }
}
