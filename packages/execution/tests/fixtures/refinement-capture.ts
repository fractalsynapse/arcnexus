import { mapping } from '../../../architecture/tests/fixtures/activity.js';
import type { Activity, Capture } from '../../../architecture/src/index.js';

type Component = Capture['components'][string];

const actors = {
  director: { component: 'direction', activity: 'planning' },
  council: [{ component: 'reviewer', activity: 'assessment' }],
  planner: { component: 'planner', activity: 'planning' },
} satisfies Pick<Capture['project'], 'director' | 'council' | 'planner'>;

/** Supply controlled authority to refinement tests exercising real admission with stubbed providers. */
export function refinementCaptureBindings() {
  const components: Record<string, Component> = {};
  for (const { component, activity } of Object.values(actors).flat()) {
    components[component] = definition(component, activity, []);
  }
  components.work = definition('work', 'documentation', ['documentation']);
  return { actors, components };
}

/** Declare the actor sequence independently of the model profile. */
function definition(id: string, name: string, sequence: string[]): Component {
  const activity: Activity = {
    role: 'fixture',
    profile: 'planner-fixture',
    instructions: '',
    ...mapping,
    standards: [],
  };
  const component = {
    id,
    purpose: 'Retain refinement evidence',
    owns: [],
    activities: { [name]: activity },
  };
  return { ...component, activityFlow: { sequence, requested: [] } };
}
