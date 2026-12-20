import { randomUUID } from 'node:crypto';

export const eventTraceHeader = 'x-arcnexus-stream-id';

/** Identify the event media type without inspecting or recording request contents. */
export function acceptsServerEvents(value?: string | null) {
  return value?.split(',').some((type) => type.split(';')[0]?.trim() === 'text/event-stream');
}

/** Correlate stream failures across transports without logging payloads, cursors or credentials. */
export function eventTrace(
  layer: 'api' | 'web' | 'launcher',
  path: string,
  incoming?: string | null,
) {
  const id = incoming && /^[a-f0-9-]{36}$/.test(incoming) ? incoming : randomUUID();
  const started = Date.now();
  const stream = streamName(path.split('?')[0] ?? '');
  return {
    id,
    record(reason: string, error?: unknown, status?: number) {
      const { name, code } =
        error instanceof Error ? { name: error.name, code: errorCode(error) } : {};
      console.info(
        JSON.stringify({
          event: 'live-stream',
          layer,
          stream,
          id,
          reason,
          status,
          name,
          code,
          elapsedMs: Date.now() - started,
        }),
      );
    },
  };
}

function streamName(path: string) {
  if (path.endsWith('/live')) return 'project';
  if (path.endsWith('/commands/current')) return 'commands';
  if (path.endsWith('/events')) return 'timeline';
  if (path.endsWith('/plan-executions') || path.endsWith('/architect-executions'))
    return 'execution-index';
  if (path.includes('/capacity-providers/') && path.endsWith('/connection')) return 'capacity';
  return 'other';
}

function errorCode(error: Error): string | undefined {
  const code = 'code' in error ? error.code : undefined;
  if (typeof code === 'string') return code;
  return error.cause instanceof Error && error.cause !== error ? errorCode(error.cause) : undefined;
}
