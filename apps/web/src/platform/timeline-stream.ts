import { followGatewayEvents } from './gateway-events.js';
import type { GatewayClient } from './gateway-client.js';

export interface TimelineFrame {
  sequence: string;
  run?: number;
  parent?: number;
  taskID?: string;
  timestamp: string | null;
  observation: unknown;
}

interface TimelineEvent {
  id: string;
  frame: TimelineFrame;
}

/** Decode ordered SSE frames without truncating split UTF-8 characters or message lines. */
export function followTimeline(
  gateway: GatewayClient,
  path: string,
  signal: AbortSignal,
  cursor: () => string | undefined,
  connection: (connected: boolean) => void,
  receive: (event: TimelineEvent) => void,
) {
  followGatewayEvents(gateway, path, {
    kind: 'observation',
    signal,
    cursor,
    connection,
    receive: (data, id) => {
      if (id) receive({ id, frame: data as TimelineFrame });
    },
  });
}
