import { agentRoutes } from '../plugins/workspace-plugin.js';
import { agentWorkspace } from './agent-workspace.js';
import { phaseRun } from './agent-run-source.js';
import { PlannerOutcome } from './planner-outcome.js';
import { planLaunch } from './plan-launch.js';
import { planFiles } from './plan-files.js';
import { planReview } from './plan-review.js';

const source = phaseRun('plan', {
  label: { actor: 'Planner', events: 'Planning events' },
  inspection: '/inspection?component=planner&activity=planning',
  steps: [
    ['approval', 'Objective review'],
    ['checks', 'Candidate checks'],
  ],
  review: planReview,
});

const files = {
  run: source,
  command: agentRoutes.plan.defaultOperation,
  families: planFiles,
} as const;
export const planPlugin = agentWorkspace({
  source,
  outcome: PlannerOutcome,
  files,
  launch: planLaunch,
});
