import { createElement as h, type ComponentType, type PropsWithChildren } from 'react';
import type { Context } from 'cordis';
import type { CommandContribution } from './command-catalog.js';
import type { AgentRunSource } from './agent-run-source.js';
import type { DisplayRegistration } from '../../../../packages/ui/src/index.js';
import type { FileWorkspaceOptions } from './guide.js';
import { GuideDisplay } from './guide-display.js';
import { fileWorkspace } from './file-workspaces.js';
import { EventDisplay } from './event-display.js';
import { ExecutionDisplay, type ExecutionOutcomeProps } from './execution-display.js';
import { ExecutionHeadingContext } from './execution-heading-context.js';
import { ExecutionScope } from './execution-scope.js';
import { ExecutionSelector } from './execution-selector.js';
import { ExecutionStartupContext } from './execution-startup-context.js';

interface AgentWorkspaceOptions<T> {
  source: AgentRunSource;
  outcome: ComponentType<ExecutionOutcomeProps<T>>;
  files?: FileWorkspaceOptions;
  controls?: ComponentType;
  launch?: Omit<CommandContribution, 'timeline'>;
}

/** Compose the shared displays around the feature's own resource and outcome. */
export function agentWorkspace<T>(options: AgentWorkspaceOptions<T>) {
  const { source } = options;
  return {
    inject: ['ui', 'webCommands', 'webCommandCatalog'],
    async apply(context: Context) {
      const binding = context.webCommands;
      const { path } = source;
      context.effect(() =>
        context.ui.registerWorkspaceFeature(path, {
          context: h(ExecutionHeadingContext, { controls: options.controls }),
          sections: [{ title: 'Context', content: h(ExecutionStartupContext) }],
          titleAction: h(ExecutionSelector),
          scope: ({ children }: PropsWithChildren) =>
            h(ExecutionScope, { binding, source }, children),
        }),
      );
      if (options.files) await context.use(fileWorkspace(options.files));
      for (const display of workspaceDisplays(options))
        context.effect(() => context.ui.registerDisplay(path, display));
      const { launch } = options;
      if (launch)
        context.effect(() => context.webCommandCatalog.register({ ...launch, timeline: true }));
    },
  };
}

function workspaceDisplays<T>({
  source,
  outcome,
  files,
}: AgentWorkspaceOptions<T>): DisplayRegistration[] {
  const { actor } = source.label;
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
    ...(files
      ? [{ id: 'files', label: 'Files', content: h(GuideDisplay, { workspace: files }) }]
      : []),
    {
      id: 'events',
      label: 'Event log',
      content: h(EventDisplay),
      defaultRegion: 1,
    },
  ];
}
