import { requestedActivity } from './research.js';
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
    description:
      'action="index" lists commands and parsers. If listed, use action="bash" and exec for a Bash command or script.',
    inputSchema: parserSchema,
  },
  {
    name: 'data',
    handler: 'data',
    description:
      'action="index" lists relations and parsers. If listed, use action="sql" and exec for a read-only SQL query.',
    inputSchema: parserSchema,
  },
  {
    name: 'service',
    handler: 'service',
    description:
      'action="index" lists assigned development services. If listed, use action="docker" and exec for a scoped operation.',
    inputSchema: parserSchema,
  },
] as const);

/** Reuse document grants for owner drafts while reading the committed task checkpoint. */
export function documentScope(task: TaskContext) {
  const committedDraft = !!task.protectedDraft && !task.capturedDocumentation;
  if (task.protectedDraft && !task.readOnly)
    throw new Error('Protected drafts require a read-only turn');
  return { documents: committedDraft || !!task.capturedDocumentation, committedDraft };
}

export function activityRequest(
  capture: ActivityAuthority,
  selection: ActivitySelection,
  task: TaskContext = {},
) {
  const { component: id, activity: name } = selection;
  const { entry, actor, grants } = capture.inspect(id, name, documentScope(task).documents);
  const component = capture.components[id]!;
  const { shell, resources, bash } = grants;
  if ((task.readOnly || task.capturedDocumentation) && (grants.services || !readOnlyShell(shell)))
    throw new Error('A read-only turn requires a read-only activity');
  const selected = { actor, component, name, activity: entry };
  return prepareView(
    {
      capture,
      selected,
      task,
      ...instructions(capture, selected, grants),
      title: 'Activity grants',
      bindings: {
        shell: { ...shell, bash },
        data: { resources },
        ...(grants.services && { service: grants.services }),
      },
    },
    projectToolBindings,
  );
}

function instructions(
  capture: ActivityAuthority,
  selected: Parameters<typeof commonReferences>[1],
  { shell, resources }: ReturnType<ActivityAuthority['inspect']>['grants'],
) {
  const { commands } = shell;
  const hints = capture.project.capabilities.hints
    ?.filter(
      (hint) =>
        hint.commands.every((name) => commands.includes(name) || shell.scripts.includes(name)) &&
        hint.resources?.every((name) => resources.includes(name)) !== false,
    )
    .map((hint) => hint.text);
  const routes = Object.entries(workflowNames).flatMap(([tool, id]) =>
    commands.includes(id) ? [{ tool, id }] : [],
  );
  const context = activityContext(capture, selected, routes, requestedActivity.bind(null, capture));
  return {
    ...context,
    references: commonReferences(capture, selected),
    guidance: {
      ...context.guidance,
      discovery:
        'Consult action index on the relevant tool when needed. Use a listed parser action with exec and --help for command details.',
      ...(hints?.length && { commandHints: hints }),
    },
  };
}
