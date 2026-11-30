import type { Client } from 'pg';
import type { ExecutionPhase } from '../execution-resources.js';
import { AttemptWindow } from '../attempt-window.js';
import type { JournalEvent } from '../journal-types.js';
import { readExecutionReference } from './execution-records.js';
import { readImportedTimeline } from './read-timeline.js';

/** Read the selected execution's display context while preserving the complete journal. */
export async function loadExecutionEvents(
  database: Client,
  remote: string,
  phase: ExecutionPhase,
  execution: string,
) {
  const task = await readExecutionReference(database, remote, phase, execution);
  if (!task) throw new Error('Execution unavailable for this phase');
  const { events } = await readImportedTimeline(database, remote, execution);
  return { task, retained: events, events: currentAttemptEvents(events, execution, task.attempt) };
}

function currentAttemptEvents(events: JournalEvent[], execution: string, attempt?: string) {
  const window = new AttemptWindow();
  let start = 0;
  for (const [index, event] of events.entries()) {
    if (window.advance(event, execution)) start = index;
  }
  return window.includes(attempt) ? events.slice(start) : [];
}
