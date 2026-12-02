import type { Activity, Capture } from '../../../architecture/src/index.js';

type Component = Capture['components'][string];

const actors = {
  director: { component: 'direction', activity: 'planning' },
  verifier: { component: 'reviewer', activity: 'assessment' },
  planner: { component: 'planner', activity: 'planning' },
} satisfies Pick<Capture['project'], 'director' | 'verifier' | 'planner'>;

/** Supply controlled authority to refinement tests exercising real admission with stubbed providers. */
export function refinementCaptureBindings(historical = false) {
  const components: Record<string, Component> = {};
  for (const { component, activity } of Object.values(actors)) {
    components[component] = definition(component, activity, [], historical);
  }
  components.work = definition('work', 'documentation', ['documentation'], historical);
  return { actors, components };
}

/** Keep the same activity definitions when exercising recorded pre-sequence authority. */
function definition(id: string, name: string, sequence: string[], historical: boolean): Component {
  const activity: Activity = {
    role: 'fixture',
    profile: 'planner-fixture',
    instructions: '',
    operations: [],
    standards: [],
  };
  const component = {
    id,
    purpose: 'Retain refinement evidence',
    owns: [],
    activities: { [name]: activity },
  };
  return historical ? component : { ...component, activityFlow: { sequence, requested: [] } };
}
