import type { Client } from 'pg';
import { z } from 'zod';
import type { ExecutionPhase } from '../execution-resources.js';
import { modelRequest } from '../../../foundation/src/model-request.js';
import { retainedEvidenceText, type EvidenceRoots } from './host-evidence.js';
import { loadExecutionEvents } from './execution-events.js';

const attribution = z.object({
  request: z.string(),
  component: z.string().optional(),
  activity: z.string().optional(),
});
const startEvent = z.object({ nativeStarted: attribution });
export const executionContextSchema = attribution
  .omit({ request: true })
  .extend({
    timestamp: z.string().nullable(),
    request: modelRequest,
  })
  .nullable();

/** Resolve the selected execution's first activation through its retained artifact receipt. */
export async function readExecutionContext(
  database: Client,
  remote: string,
  phase: ExecutionPhase,
  execution: string,
  roots?: EvidenceRoots,
) {
  const { events } = await loadExecutionEvents(database, remote, phase, execution);
  for (const frame of events) {
    if (frame.taskID !== execution) continue;
    const start = startEvent.safeParse(frame.observation);
    if (!start.success) continue;
    const { component, activity, request } = start.data.nativeStarted;
    if (
      !events.some(
        ({ run, observation }) =>
          run === frame.run && (observation as { artifact?: unknown } | null)?.artifact === request,
      )
    )
      throw new Error('Startup context artifact is not retained in this execution');
    const captured = await retainedEvidenceText(database, remote, request, roots);
    return {
      timestamp: frame.timestamp,
      component,
      activity,
      request: modelRequest.parse(JSON.parse(captured)),
    };
  }
  return null;
}
