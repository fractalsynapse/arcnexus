import { agentWorkspace } from './agent-workspace.js';
import { ArchitectOutcome } from './architect-outcome.js';

import { GuideDisplay } from './guide-display.js';

export const architectPlugin = agentWorkspace({
  phase: 'architect',
  outcome: ArchitectOutcome,
  files: GuideDisplay,
});
