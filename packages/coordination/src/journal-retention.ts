import { engineeringReport } from './contribution-scorecards.js';
import type { Journal } from './index.js';
import { architectScorecard } from './architect-scorecard.js';
import { descendantEvents } from './journal-queries.js';
import type { JournalStore } from './journal-store.js';
import type { JournalEvent, RetainedRun } from './journal-types.js';

/** Preserve honest terminal observations for a departed writer and its unfinished descendants. */
export function retire(database: JournalStore, run: number) {
  const rows = database
    .prepare(
      `
    WITH RECURSIVE descendants(id) AS (
      SELECT ? UNION ALL SELECT runs.id FROM runs JOIN descendants ON runs.parent_id = descendants.id
    ) SELECT runs.id FROM runs JOIN descendants USING(id) WHERE active = 1 ORDER BY runs.id DESC
  `,
    )
    .all(run);
  for (const { id } of rows) {
    const outcome = { kind: 'cancelled', reason: 'Task writer exited', evidence: [] };
    database
      .prepare('INSERT INTO events (run, content, recorded_at) VALUES (?, ?, ?)')
      .run(id!, JSON.stringify({ outcome }), new Date().toISOString());
    database.prepare('UPDATE runs SET active = 0 WHERE id = ?').run(id!);
  }
}

/** Restore ordered events from all attempts at the same logical task. */
export function retained(database: JournalStore, task: string): RetainedRun | undefined {
  const attempt = database
    .prepare(
      `
    SELECT runs.id FROM runs
    WHERE task_id = ?
    ORDER BY EXISTS (
      SELECT 1 FROM events WHERE events.run = runs.id AND
        (json_type(content, '$.publication') = 'object' OR json_extract(content, '$.verdict.kind') = 'accepted')
    ) DESC, runs.id DESC LIMIT 1
  `,
    )
    .get(task);
  if (!attempt) return undefined;
  const events = database
    .prepare(
      'SELECT content FROM events JOIN runs ON runs.id = events.run WHERE task_id = ? ORDER BY events.id',
    )
    .all(task)
    .map(({ content }) => JSON.parse(String(content)));
  return { run: Number(attempt.id), events };
}

/** Store one immutable observation with its assigned database identity. */
export function append(
  database: JournalStore,
  journal: Journal,
  event: unknown,
  timestamp = new Date().toISOString(),
) {
  const content = JSON.stringify(event);
  const result = database
    .prepare('INSERT INTO events (run, content, recorded_at) VALUES (?, ?, ?)')
    .run(journal.run, content, timestamp);
  return {
    sequence: String(result.lastInsertRowid),
    run: journal.run,
    taskID: journal.taskID,
    goalID: journal.goalID,
    parent: journal.parent,
    timestamp,
    observation: JSON.parse(content) as unknown,
  } satisfies JournalEvent;
}

/** Project the pending terminal observation in order before the database allocates its cursor. */
export function finishEvent(
  database: JournalStore,
  journal: Journal,
  outcome: unknown,
  architecture: boolean,
) {
  if (!architecture && !journal.retained?.events.some(isArchitecture)) {
    const summary = journal.hasMilestoneTiming
      ? { taskScorecard: engineeringReport(journal.timeline(), Date.now(), outcome) }
      : {};
    return append(database, journal, { outcome, ...summary });
  }
  const timestamp = new Date().toISOString();
  const events = descendantEvents(database, journal.taskID);
  const sequence = String(BigInt(events.at(-1)?.sequence ?? 0) + 1n);
  events.push({
    sequence,
    timestamp,
    taskID: journal.taskID,
    goalID: journal.goalID,
    run: journal.run,
    observation: { outcome },
  });
  return append(
    database,
    journal,
    { outcome, architectureScorecard: architectScorecard(events, journal.taskID) },
    timestamp,
  );
}

/** Identify the phase without relying on a project-specific activity name. */
export function isArchitecture(e: unknown) {
  return e !== null && typeof e === 'object' && 'architectureExecution' in e;
}
