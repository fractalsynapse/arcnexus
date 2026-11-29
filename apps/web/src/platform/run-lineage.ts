import type { TimelineFrame } from './timeline-stream.js';

/** Follow retained parent IDs through pauses and subsequent attempts of the same task. */
export function runLineage(frames: readonly TimelineFrame[]) {
  const runs = new Map<number, Pick<TimelineFrame, 'taskID' | 'parent'>>();
  for (const { run, taskID, parent } of frames) {
    if (run !== undefined && !runs.has(run)) runs.set(run, { taskID, parent });
  }
  return (run: number | undefined, taskID: string | undefined) => {
    if (run === undefined || taskID === undefined) return false;
    for (let parent = runs.get(run)?.parent; parent !== undefined;) {
      const ancestor = runs.get(parent);
      if (ancestor?.taskID === taskID) return true;
      parent = ancestor?.parent;
    }
    return false;
  };
}
