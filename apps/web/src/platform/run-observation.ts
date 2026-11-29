import type { Feedback, Plan } from '../../../../packages/direction/src/index.js';
import type {
  ActivityCheckpoint,
  ActivityRepair,
  TaskEvent,
} from '../../../../packages/workflow/src/index.js';
import type { RunRole } from '../../../../packages/ui/src/index.js';
import type { ActivityAttribution } from './timeline-groups.js';
import type { TimelineFrame } from './timeline-stream.js';

export interface RunObservation {
  nativeStarted?: ActivityAttribution & {
    activation: string;
    role?: string;
    milestone?: string;
    assignment?: string;
  };
  nativeFinished?: { activation: string; failure?: string; durationMs?: number };
  nativeEvent?: {
    activation: string;
    event?: { type?: string; item?: { text?: string; type?: string } };
  };
  plan?: Plan;
  supplier?: Extract<TaskEvent, { plan: Plan }>['supplier'];
  feedback?: Feedback;
  repair?: ActivityRepair;
  activation?: ActivityCheckpoint;
  architectureDelivery?: string;
  projectRequest?: {
    scope?: string;
    kind: string;
    owner?: string;
    question?: string;
    reason?: string;
  };
  projectReply?: { scope: string; owner: string; answer: string };
  outcome?: { kind?: string; commit?: string; evidence?: string[] };
}

/** The gateway retains observations of older and newer shapes in a single replay. */
export function observation(frame: TimelineFrame): RunObservation {
  const value = frame.observation;
  return value && typeof value === 'object' ? (value as RunObservation) : {};
}

/** Give each projected item both its attempt scope and stable task identity across resumes. */
export function observationPosition({ sequence, timestamp, taskID, run }: TimelineFrame) {
  return {
    id: sequence,
    timestamp,
    taskID,
    run,
    scope: JSON.stringify([taskID ?? null, run ?? null]),
  };
}

export type ObservationPosition = ReturnType<typeof observationPosition>;

/** Use explicit actor attribution for new runs and familiar component identities for old ones. */
export function actorRole(actor?: ActivityAttribution & { role?: string }): RunRole {
  if (!actor) return 'host';
  if (actor.role === 'director' || actor.role === 'reviewer') return actor.role;
  if (actor.role) return 'steward';
  if (
    actor.activity === 'planning' &&
    (actor.component === 'direction' || actor.component === 'director')
  )
    return 'director';
  if (
    actor.activity === 'assessment' &&
    (actor.component === 'reviewer' || actor.component === 'verification')
  )
    return 'reviewer';
  return 'steward';
}
