import { createElement as h, type ComponentType, type PropsWithChildren } from 'react';
import type { Context } from 'cordis';
import type { ExecutionPhase } from '../../../../packages/coordination/src/execution-resources.js';
import type { CommandBinding, DisplayRegistration } from '../../../../packages/ui/src/index.js';
import { EventDisplay } from './event-display.js';
import { ExecutionDisplay, type ExecutionOutcomeProps } from './execution-display.js';
import { ExecutionHeadingContext } from './execution-heading-context.js';
import { ExecutionScope, executionLabels } from './execution-scope.js';
import { ExecutionSelector } from './execution-selector.js';
import { ExecutionStartupContext } from './execution-startup-context.js';

interface AgentWorkspaceOptions<T> {
  phase: ExecutionPhase;
  outcome: ComponentType<ExecutionOutcomeProps<T>>;
  files?: ComponentType;
}

/** Compose the shared displays around the feature's own resource and outcome. */
export function agentWorkspace<T>(options: AgentWorkspaceOptions<T>) {
  const { phase } = options;
  return {
    inject: ['ui', 'webCommands'],
    apply(context: Context) {
      const binding = context.webCommands;
      const path = '/' + phase + '/';
      context.effect(() =>
        context.ui.registerWorkspaceFeature(path, {
          context: h(ExecutionHeadingContext),
          sections: [{ title: 'Context', content: h(ExecutionStartupContext) }],
          titleAction: h(ExecutionSelector),
          scope: ({ children }: PropsWithChildren) =>
            h(ExecutionScope, { binding, phase }, children),
        }),
      );
      for (const display of workspaceDisplays(options, binding))
        context.effect(() => context.ui.registerDisplay(path, display));
    },
  };
}

function workspaceDisplays<T>(
  { phase, outcome, files }: AgentWorkspaceOptions<T>,
  binding: CommandBinding,
): DisplayRegistration[] {
  const { actor } = executionLabels[phase];
  return [
    {
      id: 'metrics',
      label: actor + ' metrics',
      content: h(ExecutionDisplay, { kind: 'metrics' }),
    },
    {
      id: 'outcome',
      label: actor + ' outcome',
      content: h(ExecutionDisplay<T>, { kind: 'outcome', outcome }),
      defaultRegion: 1,
    },
    ...(files ? [{ id: 'files', label: 'Files', content: h(files) }] : []),
    {
      id: 'events',
      label: 'Event log',
      content: h(EventDisplay, { binding }),
      defaultRegion: 1,
    },
  ];
}
