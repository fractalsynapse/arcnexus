import { documentScope } from '../../architecture/src/index.js';
import { executionRelations } from '../../data/src/index.js';
import { Context } from 'cordis';
import type { Agent } from '../../agent/src/index.js';
import { shellPlugin } from '../../shell/src/index.js';
import { servicePlugin } from '../../service/src/index.js';
import { dataPlugin, type DataScope } from '../../data/src/index.js';
import { claimedProjectTools, type TaskActivation } from './project-tools.js';
import type { HostTask } from './index.js';
import { guestWorkspace } from './check-sandbox.js';

/** Install trusted parser adapters under the exact activity and login scope. */
export async function projectParsers(resources: readonly string[], expected: DataScope) {
  const plugins = new Context();
  await plugins.use(shellPlugin);
  await plugins.use(servicePlugin);
  await plugins.use(
    dataPlugin(
      ({ scope, resource, operation }) =>
        operation === 'sql' &&
        scope.project === expected.project &&
        scope.execution === expected.execution &&
        scope.principal === expected.principal &&
        resources.includes(resource),
    ),
  );
  return plugins;
}

/** Bind a foreground receipt to fresh project tools for one authenticated turn. */
export function foregroundTools(
  task: HostTask,
  agent: Agent,
  openAnalyst?: Parameters<typeof claimedProjectTools>[2]['openAnalyst'],
): TaskActivation {
  return async (selection, { task: input, bindServices, ...runtime }, observe) => {
    const { capture: authority } = task;
    const validate = writer(task, runtime.signal);
    await validate();
    const workspace = task.config.harness ? guestWorkspace : runtime.worktree;
    const view = agent.prepareRequest(authority, selection, { ...input, worktree: workspace });
    const { documents, committedDraft } = documentScope(input);
    const resources = authority.inspect(selection.component, selection.activity, documents).grants
      .resources;
    const scope = readerScope(task, selection.component, resources);
    const endpoint = await claimedProjectTools(
      await projectParsers(resources, scope),
      { ...selection, authority, documents, committedDraft },
      {
        ...runtime,
        validate,
        services: documents ? undefined : bindServices?.(selection, input),
        scope,
        openAnalyst,
      },
      observe,
    );
    return Object.assign(endpoint, { view, validate });
  };
}

function writer(task: HostTask, signal: AbortSignal) {
  const authority = task.capture;
  return async () => {
    signal.throwIfAborted();
    task.journal.assertWriter();
    if (task.capture !== authority) throw new Error('Activity authority changed during activation');
  };
}

function readerScope(task: HostTask, principal: string, resources: readonly string[]) {
  const project = task.capture.source.remote;
  const scoped = resources.some((name) => executionRelations.includes(name));
  return { project, principal, ...(scoped && { execution: task.taskID }) };
}
