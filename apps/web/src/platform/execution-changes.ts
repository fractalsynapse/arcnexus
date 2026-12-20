import { useEffect, useState } from 'react';
import { followGatewayEvents } from './gateway-events.js';
import { useBrowserPlatform } from './browser-platform.js';

/** Share one reconnecting project notice stream among the mounted execution reads. */
export function useExecutionChanges(notice: string, path?: string) {
  const { gateway } = useBrowserPlatform();
  const [epoch, tick] = useState(0);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (!path) return;
    const lifetime = new AbortController();
    const listener = {
      kind: 'journal' as const,
      connection: (connected: boolean) => setFailed(connected ? undefined : path),
      receive: () => tick((value) => value + 1),
    };
    if (gateway.followProject(path, lifetime.signal, listener)) return () => lifetime.abort();
    followGatewayEvents(gateway, path, {
      kind: notice,
      signal: lifetime.signal,
      connection: listener.connection,
      receive: listener.receive,
    });
    return () => lifetime.abort();
  }, [gateway, path, notice]);
  return { epoch, disconnected: !!path && failed === path };
}
