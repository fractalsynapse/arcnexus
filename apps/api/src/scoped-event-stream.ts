import type { TimelineChanges } from '../../../packages/coordination/src/index.js';
import type { DataScope } from '../../../packages/data/src/index.js';
import {
  acceptsServerEvents,
  eventTrace,
  eventTraceHeader,
} from '../../../packages/foundation/src/server-event-log.js';

export function acceptsEvents(request: Request) {
  return acceptsServerEvents(request.headers.get('accept'));
}

/** Subscribe before reading so the stream can observe any committed change during the first read. */
export async function scopedEventStream(
  request: Request,
  scope: DataScope,
  changes: TimelineChanges,
  read: (change?: unknown) => Promise<string>,
) {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([lifetime.signal, request.signal]);
  try {
    const iterator = await changes(scope, signal);
    const initial = await read();
    const trace = eventTrace(
      'api',
      new URL(request.url).pathname,
      request.headers.get(eventTraceHeader),
    );
    const logFailure = (error: unknown) => {
      if (!signal.aborted) trace.record('subscription-failed', error);
    };
    return new Response(eventBody(iterator, initial, read, lifetime, logFailure), {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  } catch (error) {
    lifetime.abort();
    throw error;
  }
}

function eventBody(
  iterator: AsyncIterator<unknown>,
  initial: string,
  read: (change?: unknown) => Promise<string>,
  lifetime: AbortController,
  logFailure: (error: unknown) => void,
) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(stream) {
      stream.enqueue(encoder.encode(initial || ': connected\n\n'));
    },
    async pull(stream) {
      try {
        const change = await iterator.next();
        if (change.done) {
          lifetime.abort();
          return stream.close();
        }
        stream.enqueue(encoder.encode((await read(change.value)) || ': observed\n\n'));
      } catch (error) {
        logFailure(error);
        lifetime.abort();
        stream.error(error);
      }
    },
    cancel: () => lifetime.abort(),
  });
}
