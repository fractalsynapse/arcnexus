import { EventEmitter, on } from 'node:events';
import { escapeIdentifier, type Client } from 'pg';
import { textDigest } from '../../../foundation/src/index.js';

const admissions = 'arcnexus_workflow_requests';

/** Listen before checking for work so a concurrently submitted request cannot be missed. */
export async function subscribeWorkflowRequests(
  database: Client,
  remote: string | readonly string[],
  signal: AbortSignal,
  channel: string | readonly string[] = admissions,
) {
  const channels = typeof channel === 'string' ? [channel] : channel;
  const events = new EventEmitter();
  const lifetime = new AbortController();
  const combined = AbortSignal.any([signal, lifetime.signal]);
  const identities = new Set((typeof remote === 'string' ? [remote] : remote).map(textDigest));
  const receive = (notice: { channel: string; payload?: string }) => {
    if (channels.includes(notice.channel) && notice.payload && identities.has(notice.payload))
      events.emit('changed');
  };
  combined.throwIfAborted();
  watch(database, combined, lifetime, receive);
  try {
    return await listen(database, events, combined, channels);
  } catch (error) {
    lifetime.abort(error);
    throw error;
  }
}

async function listen(
  database: Client,
  events: EventEmitter,
  signal: AbortSignal,
  channels: readonly string[],
) {
  const pending = on(events, 'changed', { signal });
  for (const channel of channels) await database.query('LISTEN ' + escapeIdentifier(channel));
  return pending;
}

function watch(
  database: Client,
  combined: AbortSignal,
  lifetime: AbortController,
  receive: (notice: { channel: string; payload?: string }) => void,
) {
  const abort = (error: Error) => lifetime.abort(error);
  database.on('notification', receive);
  database.once('error', abort);
  combined.addEventListener(
    'abort',
    () => {
      database.off('notification', receive);
      database.off('error', abort);
    },
    { once: true },
  );
}
