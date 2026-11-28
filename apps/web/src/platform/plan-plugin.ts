import { agentWorkspace } from './agent-workspace.js';
import { GuideDisplay } from './guide-display.js';
import { PlannerOutcome } from './planner-outcome.js';

export const planPlugin = agentWorkspace({
  phase: 'plan',
  outcome: PlannerOutcome,
  files: GuideDisplay,
});
