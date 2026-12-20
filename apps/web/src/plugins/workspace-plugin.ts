import type { Context } from 'cordis';
import { createElement as h } from 'react';
import type { Workspace } from '../../../../packages/ui/src/index.js';
import { RefineButton } from '../refine-button.js';

function agentRoute(operation: 'plan' | 'architect' | 'run', label: string) {
  return {
    path: '/' + operation + '/',
    label,
    defaultColumns: 2,
    defaultOperation: operation,
  } as const;
}

export const agentRoutes = {
  plan: agentRoute('plan', 'Plan'),
  architect: agentRoute('architect', 'Architect'),
  run: agentRoute('run', 'Run'),
};

const workspaces = [
  agentRoutes.plan,
  agentRoutes.architect,
  agentRoutes.run,
  { path: '/release/', label: 'Release' },
] satisfies Workspace[];

export function workspacePlugin() {
  return {
    inject: ['ui', 'webCommands'],
    /** Register the frame's workspace links and route-specific header action. */
    apply(context: Context) {
      const headerAction = h(RefineButton, { binding: context.webCommands });
      for (const item of workspaces)
        context.effect(() => context.ui.register({ ...item, headerAction }));
    },
  };
}
