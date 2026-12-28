import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { JournalReader, JournalStore } from './journal-store.js';
import { textDigest as digest } from '../../foundation/src/index.js';
import type { JournalEvent } from './journal-types.js';

const retained = `
  WITH RECURSIVE descendants(task_id) AS (
    SELECT ?
    UNION
    SELECT child.task_id
    FROM runs AS child
    JOIN runs AS parent ON parent.id = child.parent_id
    JOIN descendants ON descendants.task_id = parent.task_id
  ), retained AS (
    SELECT events.id, events.run, runs.task_id, runs.goal_id, runs.parent_id,
      events.recorded_at, events.content
    FROM events
    JOIN runs ON runs.id = events.run
    WHERE runs.task_id IN (SELECT task_id FROM descendants)
  )
`;

export interface TimelineWindow {
  after?: string;
  through?: string;
}

export interface TimelineSlice {
  events: JournalEvent[];
  through?: string;
}

/** Read all attempts of one logical task and its nested logical descendants in event order. */
export function descendantEvents(
  database: JournalReader,
  task: string,
  { after, through }: TimelineWindow = {},
): JournalEvent[] {
  return database
    .prepare(
      `
      ${retained}
      SELECT CAST(id AS TEXT) AS sequence, run, task_id, goal_id, parent_id, recorded_at, content
      FROM retained
      WHERE (:after IS NULL OR id > :after) AND (:through IS NULL OR id <= :through)
      ORDER BY id
    `,
    )
    .all({ after: after ?? null, through: through ?? null }, task)
    .map((row) => ({
      sequence: String(row.sequence),
      run: Number(row.run),
      taskID: String(row.task_id),
      goalID: String(row.goal_id),
      parent: row.parent_id === null ? undefined : Number(row.parent_id),
      timestamp: typeof row.recorded_at === 'string' ? row.recorded_at : null,
      observation: JSON.parse(String(row.content)) as unknown,
    }));
}

/** Inspect an existing journal without creating or migrating stores. */
export function readTimelineFile(
  path: string,
  task: string,
  window: TimelineWindow,
): TimelineSlice {
  try {
    statSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if (window.after !== undefined || window.through !== undefined)
      throw new Error('Timeline cursor is unavailable in this execution', { cause: error });
    return { events: [] };
  }
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return readTimeline(database, task, window);
  } finally {
    database.close();
  }
}

/** Pin one consistent read view when resolving and replaying a cursor window. */
export function readTimeline(
  database: JournalReader & { exec(sql: string): void },
  task: string,
  window: TimelineWindow,
): TimelineSlice {
  database.exec('BEGIN');
  try {
    for (const cursor of [window.after, window.through]) {
      if (cursor !== undefined) verifyCursor(database, task, cursor);
    }
    if (window.after && window.through && BigInt(window.after) > BigInt(window.through))
      throw new Error('Timeline cursor window is reversed');
    const end = window.through ?? newestSequence(database, task);
    if (!end) return { events: [] };
    return {
      events: descendantEvents(database, task, { after: window.after, through: end }),
      through: end,
    };
  } finally {
    database.exec('ROLLBACK');
  }
}

/** Resolve a cursor only within the selected logical task and its retained descendants. */
function verifyCursor(database: JournalReader, task: string, cursor: string) {
  if (
    !/^[1-9][0-9]*$/.test(cursor) ||
    !database.prepare(`${retained} SELECT 1 FROM retained WHERE id = ?`).get(task, cursor)
  )
    throw new Error('Timeline cursor is unavailable in this execution');
}

function newestSequence(database: JournalReader, task: string) {
  const row = database
    .prepare(`${retained} SELECT CAST(MAX(id) AS TEXT) AS sequence FROM retained`)
    .get(task);
  return typeof row?.sequence === 'string' ? row.sequence : undefined;
}

export const verifiedTerminal = `
  SELECT events.id, events.run, runs.task_id, runs.goal_id
  FROM events JOIN runs ON runs.id = events.run
  WHERE json_extract(content, '$.outcome.commit') = ?
    AND (
      json_extract(content, '$.outcome.kind') = 'merged'
      OR (json_extract(content, '$.outcome.kind') = 'satisfied' AND EXISTS (
        SELECT 1 FROM events reviewed WHERE reviewed.run = events.run
          AND json_type(reviewed.content, '$.candidate.unchanged') = 'true'
          AND json_extract(reviewed.content, '$.verdict.kind') = 'accepted'
      ))
    )
  ORDER BY events.id DESC LIMIT 1
`;

const recentFindings = `
  SELECT incident.id, incident.run, runs.goal_id, incident.content
  FROM events AS incident JOIN runs ON runs.id = incident.run
  WHERE (
    json_extract(incident.content, '$.outcome.kind') IN ('failed', 'blocked', 'cancelled')
    OR json_type(incident.content, '$.repair') = 'object'
    OR json_type(incident.content, '$.stewardRepair') = 'object'
  ) AND NOT EXISTS (
    SELECT 1 FROM events AS gate
    WHERE gate.run = incident.run
      AND json_extract(gate.content, '$.clarification.question') =
          json_extract(incident.content, '$.outcome.reason')
      AND json_type(gate.content, '$.clarification.answer') IS NULL
  )
  ORDER BY incident.id DESC
`;

export function researchReports(
  database: JournalReader,
  component: string,
  id?: string,
): unknown[] {
  return database
    .prepare(
      `
      SELECT json_extract(content, '$.researchResult') AS report
      FROM events
      WHERE json_extract(content, '$.researchResult.component') = ?
        AND json_type(content, '$.researchResult.archive') = 'text'
        AND (CAST(? AS TEXT) IS NULL OR json_extract(content, '$.researchResult.request.id') = ?)
      ORDER BY events.id DESC
    `,
    )
    .all(component, id ?? null, id ?? null)
    .map(({ report }) => JSON.parse(String(report)));
}

export function completedRefinementRounds(database: JournalReader): JournalEvent[] {
  return database
    .prepare(
      `
      SELECT events.id, events.run, runs.task_id, runs.goal_id, runs.parent_id,
        events.recorded_at, events.content
      FROM events JOIN runs ON runs.id = events.run
      WHERE json_type(events.content, '$.completedRound') = 'object'
      ORDER BY events.id
    `,
    )
    .all()
    .map((row) => ({
      sequence: String(row.id),
      run: Number(row.run),
      taskID: String(row.task_id),
      goalID: String(row.goal_id),
      parent: row.parent_id === null ? undefined : Number(row.parent_id),
      timestamp: typeof row.recorded_at === 'string' ? row.recorded_at : null,
      observation: JSON.parse(String(row.content)) as unknown,
    }));
}

/** Read the recorded repairs in newest-first order. */
export function findings(database: JournalReader) {
  return database
    .prepare(recentFindings)
    .all()
    .map(({ id, run, goal_id, content }) => ({
      id,
      run,
      goal: goal_id,
      observation: JSON.parse(String(content)) as unknown,
    }));
}

/** Resolve the exact observed staging verification and its originating evidence. */
export function verifiedRun(database: JournalReader, revision: string) {
  const terminal = database.prepare(verifiedTerminal).get(revision);
  if (!terminal) return;
  const events = database
    .prepare(
      `
      SELECT content FROM events JOIN runs ON runs.id = events.run
      WHERE task_id = ? AND events.id <= ? ORDER BY events.id
    `,
    )
    .all(terminal.task_id!, terminal.id!)
    .map(({ content }) => JSON.parse(String(content)) as unknown);
  return { id: `run:${terminal.run}`, goalID: String(terminal.goal_id), events };
}

/** Resume an unfinished foreground cycle, or give the next completed assessment a fresh identity. */
export function cycleIdentity(database: JournalReader, key: string) {
  const row = database
    .prepare(
      `
    SELECT runs.id, runs.task_id, (
      SELECT json_extract(terminal.content, '$.outcome') FROM events terminal
      WHERE terminal.run = runs.id AND json_type(terminal.content, '$.outcome') = 'object'
      ORDER BY terminal.id DESC LIMIT 1
    ) AS outcome
    FROM runs JOIN events marker ON marker.run = runs.id
    WHERE runs.parent_id IS NULL AND json_extract(marker.content, '$.cycle') = ?
    ORDER BY runs.id DESC LIMIT 1
  `,
    )
    .get(key);
  if (!row) return key;
  const outcome =
    typeof row.outcome === 'string' ? (JSON.parse(row.outcome) as { kind: string }) : undefined;
  const completed =
    outcome?.kind === 'planned' || outcome?.kind === 'merged' || outcome?.kind === 'refined';
  return completed ? digest(JSON.stringify([key, Number(row.id)])) : String(row.task_id);
}

const samePrincipal = `AND EXISTS (
         SELECT 1 FROM arcnexus_coordination.workflow_requests prior
         JOIN arcnexus_coordination.workflow_requests caller
           ON caller.project=prior.project AND caller.principal=prior.principal
         WHERE prior.project=r.project AND prior.id=r.request_id AND caller.id=?
       )`;

/** Read only accepted graph records for a different, inactive top-level receipt in this project. */
export function priorGraph(reader: JournalStore, goal: string, current: string) {
  const relation = (table: 'events' | 'runs') =>
    reader.stagingReceipt
      ? `(SELECT * FROM arcnexus_coordination.${table} WHERE project=current_setting('arcnexus.project'))`
      : table;
  const runs = relation('runs');
  const receipt = reader.stagingReceipt;
  const key = receipt ? 'request_id' : 'task_id';
  const rows = reader
    .prepare(
      `
   WITH accepted AS (
      SELECT e.id,e.content,r.task_id,r.${key} AS origin FROM ${runs} r JOIN ${relation('events')} e ON e.run=r.id
      WHERE r.goal_id=? AND r.goal=? AND r.${key}<>? AND r.parent_id IS NULL
        ${receipt ? samePrincipal : ''}
        AND json_extract(e.content,'$.graph.identity') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM ${runs} other WHERE other.${key}=r.${key} AND other.active=1)
   )
   SELECT task_id,origin,content FROM accepted
   WHERE origin=(SELECT origin FROM accepted WHERE id=(SELECT max(id) FROM accepted))
   ORDER BY id`,
    )
    .all(digest(goal), goal, receipt ?? current, ...(receipt ? [receipt] : []));
  if (!rows.length) return;
  return {
    task: String(rows[0]!.task_id),
    ...(receipt && { receipt: String(rows[0]!.origin) }),
    records: rows.map(({ content }) => JSON.parse(String(content)) as unknown),
  };
}
