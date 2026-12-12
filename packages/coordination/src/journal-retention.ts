import type { JournalStore } from './journal-store.js';
import type { RetainedRun } from './journal-types.js';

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
