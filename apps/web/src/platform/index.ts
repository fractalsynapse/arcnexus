import type { Context } from 'cordis';
import { architectPlugin } from './architect-plugin.js';
import { connectionManagementPlugin } from './connection-management-plugin.js';
import { planPlugin } from './plan-plugin.js';
import { architectFilePlugin, planFilePlugin } from './file-workspaces.js';
import { projectManagementPlugin } from './project-management-plugin.js';
import { outcomeFileWorkspace } from './outcome-file-workspace.js';
import './platform.css';

export const platformUiPlugin = {
  inject: ['ui', 'webPlatform'],
  /** Compose the authenticated platform's independent browser features. */
  async apply(context: Context) {
    await context.use(connectionManagementPlugin);
    await context.use(projectManagementPlugin);
    await context.use(planPlugin);
    await context.use(planFilePlugin);
    await context.use(architectPlugin);
    await context.use(architectFilePlugin);
    await context.use(outcomeFileWorkspace);
  },
};
