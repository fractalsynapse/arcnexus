import { isArchitecture } from '../journal-retention.js';
import { executionJournal } from './retired-discovery.js';
import { architectScorecard, type ArchitectScorecard } from '../architect-scorecard.js';
import type { JournalEvent } from '../journal-types.js';
import type { HistoryDatabase } from './artifacts.js';
import { readImportedTimeline } from './read-timeline.js';

/** Recover only path metadata for observations predating inline read paths. */
async function historicalPaths(
  database: HistoryDatabase,
  project: string,
  execution: string,
  events: JournalEvent[],
) {
  const sources = events.flatMap(({ taskID, observation }) => {
    const { operation } = (observation ?? {}) as {
      operation?: { name: string; phase: string; source: string; readPath?: string };
    };
    return taskID === execution &&
      operation?.name === 'read-file' &&
      operation.phase === 'completed' &&
      !operation.readPath
      ? [operation.source]
      : [];
  });
  if (!sources.length) return new Map<string, string>();
  const { rows } = await database.query<{ reference: string; path: string }>(
    `
    SELECT reference, convert_from(contents,'UTF8')::jsonb#>>'{result,structuredContent,path}' AS path
    FROM arcnexus_coordination.artifacts
    WHERE project=$1 AND execution=$2 AND text_content AND reference IN
      (SELECT jsonb_array_elements_text($3::jsonb))`,
    [project, execution, JSON.stringify(sources)],
  );
  return new Map(rows.map(({ reference, path }) => [reference, path]));
}

/** Use the terminal snapshot when available or replay the identical projection for older writers. */
export async function readScorecard(
  database: HistoryDatabase,
  project: string | undefined,
  execution: string,
  retained?: JournalEvent[],
) {
  if (!project) throw new Error('Project unavailable');
  if (!retained) {
    const card = await terminalCard(database, project, execution);
    if (card?.version === 1) return card;
  }
  const events = retained ?? (await readImportedTimeline(database, project, execution)).events;
  const last = events.findLast((frame) => frame.taskID === execution)?.observation as
    { architectureScorecard?: ArchitectScorecard } | undefined;
  if (last?.architectureScorecard?.version === 1) return last.architectureScorecard;
  if (
    !retained &&
    !events.some((frame) => frame.taskID === execution && isArchitecture(frame.observation))
  )
    throw new Error('Architecture execution unavailable');
  return architectScorecard(
    events,
    execution,
    await historicalPaths(database, project, execution, events),
  );
}

/** A completed assessment needs one small read even when the transcript is large. */
async function terminalCard(database: HistoryDatabase, project: string, execution: string) {
  const { rows } = await database.query<{ card: ArchitectScorecard | null }>(
    `
  SELECT e.content::jsonb->'architectureScorecard' AS card
  FROM arcnexus_coordination.events e JOIN arcnexus_coordination.runs r
    ON r.project=e.project AND r.id=e.run
  WHERE r.project=(${executionJournal}) AND r.task_id=$2
  ORDER BY e.id DESC FETCH FIRST ROW ONLY`,
    [project, execution],
  );
  return rows[0]?.card;
}
