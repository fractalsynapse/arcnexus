import { agentRoutes } from '../plugins/workspace-plugin.js';
import { agentWorkspace } from './agent-workspace.js';
import { phaseRun } from './agent-run-source.js';
import { ArchitectOutcome } from './architect-outcome.js';
import { architectFiles } from './architect-files.js';
import { architectReview } from './architect-review.js';

const source = phaseRun('architect', {
  label: { actor: 'Architect', events: 'Architecture events' },
  inspection: '/inspection/architect',
  steps: [
    ['approval', 'Architecture batch'],
    ['ownership', 'Ownership check'],
  ],
  review: architectReview,
});

const files = {
  run: source,
  command: agentRoutes.architect.defaultOperation,
  families: architectFiles,
} as const;
export const architectPlugin = agentWorkspace({
  source,
  outcome: ArchitectOutcome,
  files,
  launch: {
    operation: 'architect',
    command: 'architecture_update',
    request(instruction) {
      if (!instruction || !/^--activity(?:\s|$)/.test(instruction))
        return { command: 'architecture_update', feedback: instruction };
      const selection = /^--activity\s+(\S+)(?:\s+([\s\S]+))?$/.exec(instruction);
      if (!selection) throw new Error('Enter an Architect activity after --activity.');
      return { command: 'architecture_update', activity: selection[1], feedback: selection[2] };
    },
  },
});
