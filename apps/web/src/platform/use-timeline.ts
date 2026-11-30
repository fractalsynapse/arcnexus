import { useEffect, useState } from 'react';
import { followTimeline, type TimelineFrame } from './timeline-stream.js';
import {
  useBrowserPlatform,
  type BrowserPlatform,
  type TimelineSnapshot,
} from './browser-platform.js';
import { followJournal } from './timeline-replay.js';

/** Keep the applied cursor when a panel closes or its network connection ends. */
export function useTimeline(path?: string, exact = false) {
  const platform = useBrowserPlatform();
  const [live, setLive] = useState<{ key: string; disconnected: boolean }>();
  useEffect(() => {
    if (!path) return;
    return subscribeTimeline(platform, path, exact, (disconnected) =>
      setLive({ key: path, disconnected }),
    );
  }, [exact, platform, path]);
  return {
    frames: (path && platform.timelines.get(path)?.frames) || [],
    disconnected: live?.key === path && live?.disconnected,
  };
}

function subscribeTimeline(
  { gateway, timelines }: BrowserPlatform,
  path: string,
  exact: boolean,
  notify: (disconnected: boolean) => void,
) {
  const controller = new AbortController();
  const snapshot = timelines.get(path) ?? { frames: [] };
  timelines.set(path, snapshot);
  const connection = (connected: boolean) => notify(!connected);
  const { signal } = controller;
  const read = (batch: TimelineFrame[]) => {
    for (const frame of batch) append(snapshot, frame);
    notify(false);
  };
  if (exact || !followJournal(gateway, path, signal, snapshot, read, connection))
    followTimeline(
      gateway,
      path,
      signal,
      () => snapshot.cursor,
      connection,
      ({ id, frame }) => {
        if (!append(snapshot, frame)) return;
        snapshot.cursor = id;
        notify(false);
      },
    );
  return () => controller.abort();
}

function append(snapshot: TimelineSnapshot, frame: TimelineFrame) {
  const last = snapshot.frames.at(-1)?.sequence;
  if (last && BigInt(frame.sequence) <= BigInt(last)) return false;
  snapshot.frames.push(frame);
  return true;
}
