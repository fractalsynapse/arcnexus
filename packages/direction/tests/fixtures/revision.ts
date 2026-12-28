import {
  requestActivity as activity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { activities, type Milestone } from '../../src/index.js';
import type { HostTask } from '../../../execution/src/index.js';
/** Build distinct acceptance identities without embedding real project policy in the fixture. */
export function milestone(id: string): Milestone {
  return {
    id,
    owner: 'direction',
    criteria: [{ id, description: `Retain ${id}` }],
    steps: activities.map((activity) => ({
      activity,
      checklist: [{ id: activity, criteria: [id], expected: activity }],
    })),
  };
}

export function directionCatalog(check?: string) {
  const planning = check ? { ...activity, verification: [check] } : activity;
  const component = {
    id: 'direction',
    activityFlow: { sequence: activities, requested: [] },
    activities: { ...Object.fromEntries(activities.map((name) => [name, activity])), planning },
  };
  return requestAuthority(
    component,
    { activities: { research: activity }, activityFlow: { sequence: ['research'], requested: [] } },
    { director: { component: 'direction', activity: 'planning' } },
  );
}

export function setAssignmentSequence(task: HostTask, sequence: string[]) {
  const owner = task.capture.components.direction!;
  task.capture = {
    ...task.capture,
    components: {
      ...task.capture.components,
      direction: {
        ...owner,
        activities: { ...owner.activities, 'cross-check': activity },
        activityFlow: { sequence, requested: [] },
      },
    },
  };
}
