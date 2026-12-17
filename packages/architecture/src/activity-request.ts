import { parserSchema } from '../../foundation/src/index.js';
import { readOnlyShell, type ActivityAuthority } from './authority.js';
import { freeze } from './catalog.js';
import type { ActivitySelection } from './activity.js';
import { workflowNames } from './tools.js';
import { commonReferences, prepareView, activityContext, type TaskContext } from './request.js';

export const projectToolBindings = freeze([
  {
    name: 'shell',
    handler: 'shell',
    description: 'Index commands or run authorized Bash.',
    inputSchema: parserSchema,
  },
  {
    name: 'data',
    handler: 'data',
    description: 'Index relations or query them with read-only SQL.',
    inputSchema: parserSchema,
  },
] as const);

function report(capture: ActivityAuthority, component: string, name: string) {
  const owner = capture.components[component];
  if (owner?.activityFlow.requested.includes(name)) return owner.activities[name];
}

export function activityRequest(
  capture: ActivityAuthority,
  selection: ActivitySelection,
  task: TaskContext = {},
) {
  const { component: id, activity: name } = selection;
  const { entry, actor, grants } = capture.inspect(id, name, !!task.capturedDocumentation);
  const component = capture.components[id]!;
  const { shell, resources, bash } = grants;
  if ((task.readOnly || task.capturedDocumentation) && !readOnlyShell(shell))
    throw new Error('A read-only turn requires a read-only activity');
  const selected = {
    actor,
    component,
    name,
    activity: { ...entry, verification: shell.verification },
  };
  return prepareView(
    {
      capture,
      selected,
      task,
      ...instructions(capture, selected, shell.commands),
      title: 'Activity grants',
      bindings: { shell: { ...shell, bash }, data: { resources } },
    },
    projectToolBindings,
  );
}

function instructions(
  capture: ActivityAuthority,
  selected: Parameters<typeof commonReferences>[1],
  commands: readonly string[],
) {
  const routes = Object.entries(workflowNames).flatMap(([tool, id]) =>
    commands.includes(id) ? [{ tool, id }] : [],
  );
  const context = activityContext(capture, selected, routes, report.bind(null, capture));
  return {
    ...context,
    references: commonReferences(capture, selected),
    guidance: {
      ...context.guidance,
      discovery:
        'Use shell and data with action index. Use a listed parser action with exec for authorized commands or queries. Use --help for command details.',
    },
  };
}
