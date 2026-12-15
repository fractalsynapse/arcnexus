import { EventEmitter, on } from 'node:events';
import type { Client } from 'pg';
import { textDigest } from '../../../foundation/src/index.js';
import type { ResolveJournalProject } from '../data.js';
import type { TimelineChanges } from '../timeline-feed.js';

const channel = 'arcnexus_journal_events';

/** Subscribe before replay. PostgreSQL emits notices only when the writer commits. */
export function postgresTimelineChanges(
  database: Client,
  resolve: ResolveJournalProject,
): TimelineChanges {
  const notifications = new EventEmitter();
  notifications.setMaxListeners(0);
  const lifetime = new AbortController();
  database.on('notification', ({ channel: source, payload }) => {
    if (source === channel && payload && /^[a-f0-9]{64}$/.test(payload))
      notifications.emit(payload);
  });
  database.once('error', (error) => lifetime.abort(error));
  database.once('end', () => lifetime.abort());
  let listening: Promise<unknown> | undefined;
  return async (scope, signal, selection) => {
    const remote = await resolve(scope);
    if (!remote) throw new Error('Project journal unavailable');
    const combined = AbortSignal.any([lifetime.signal, signal]);
    combined.throwIfAborted();
    await (listening ??= database.query('LISTEN ' + channel));
    combined.throwIfAborted();
    const identity = selection?.execution ? remote + '/' + selection.execution : remote;
    return on(notifications, textDigest(identity), { signal: combined }) as AsyncIterator<void>;
  };
}
