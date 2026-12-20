import type { TimelineFrame } from '../../src/platform/timeline-stream.js';

/** Replay fixture observations through the browser's ordered event decoder. */
export function observationFeed(
  observations: readonly unknown[],
  scope?: (index: number) => Pick<TimelineFrame, 'taskID' | 'run' | 'parent'>,
) {
  return observations
    .map((observation, index) => {
      const sequence = String(index + 1);
      const frame = { observation, sequence, timestamp: null, ...scope?.(index) };
      return `id: ${sequence}\nevent: observation\ndata: ${JSON.stringify(frame)}\n\n`;
    })
    .join('');
}
