import type { JournalEvent } from '../../coordination/src/index.js';
import { engineeringReport } from '../../coordination/src/index.js';
import { measureOptimization } from '../../coordination/src/optimization-metrics.js';

/** Retain optimization, elapsed time and token/cost figures with the final checkpoint. */
export function closureMetrics(
  frames: JournalEvent[],
  taskID: string,
  outcome: { kind: 'merged'; commit: string },
) {
  const report = engineeringReport(frames, Date.now(), outcome);
  return {
    optimization: measureOptimization(frames, taskID) ?? null,
    report: {
      elapsedMs: report.elapsedMs,
      nativeElapsedMs: report.nativeElapsedMs,
      usage: report.usage,
      cost: report.cost,
    },
  };
}
