import { Agent } from '../../../packages/agent/src/index.js';
import { Context } from 'cordis';
import type { Client } from 'pg';
import { hostedAnalystPlugin } from '../../db/src/index.js';
import {
  type ActivitySelection,
  type ActivityInspection,
  type TaskContext,
  type ActivityAuthority,
} from '../../../packages/architecture/src/index.js';
import { guestWorkspace, claimedProjectTools } from '../../../packages/execution/src/index.js';
import { shellPlugin } from '../../../packages/shell/src/index.js';
import { dataPlugin } from '../../../packages/data/src/index.js';

type Assignment = Parameters<typeof hostedAnalystPlugin>[1] & { directory: string };
type Inputs = Parameters<typeof claimedProjectTools>;
type Task = Omit<TaskContext, 'worktree'>;
type Runtime = { task: Task } & Omit<Inputs[2], 'scope' | 'validate' | 'openAnalyst'>;
declare module 'cordis' {
  interface Context {
    hostedTools: {
      inspect(selection: ActivitySelection, task?: Task): ActivityInspection;
      activate(
        selection: ActivitySelection,
        runtime: Runtime,
        observe: Inputs[3],
      ): Promise<Awaited<ReturnType<typeof claimedProjectTools>> & { view: ActivityInspection }>;
    };
  }
}

/** Resolve authority from the launch assignment once, outside any mutable candidate checkout. */
export function hostedToolsPlugin(database: Client, assignment: Assignment) {
  const { directory, revision } = assignment;
  return {
    inject: ['architecture'],
    async apply(context: Context) {
      const readers = new Context();
      await readers.use(hostedAnalystPlugin(database, assignment));
      let captured: ActivityAuthority | undefined;
      const capture = () =>
        (captured ??= context.architecture.captureAuthority(directory, revision));
      context.provide('hostedTools', service(new Agent(context.architecture), readers, capture));
    },
  };
}

function service(
  agent: Agent,
  readers: Context,
  capture: () => ActivityAuthority,
): Context['hostedTools'] {
  const prepare = (task?: Task) => ({ ...task, worktree: guestWorkspace });
  return {
    inspect(selection, task) {
      return agent.inspectActivity(capture(), selection, prepare(task));
    },
    async activate({ component, activity }, { task, ...runtime }, observe) {
      const authority = capture();
      const selection = { authority, component, activity };
      const binding = await readers.hostedAnalyst.bind(selection);
      const execute = async (view: ActivityInspection) => {
        const plugins = await parsers(
          authority.inspect(component, activity).grants.resources,
          binding.scope,
        );
        const input = { ...runtime, ...binding };
        const endpoint = await claimedProjectTools(plugins, selection, input, observe);
        return Object.assign(endpoint, { view });
      };
      return agent.activateActivity(authority, selection, prepare(task), execute, runtime.signal);
    },
  };
}

async function parsers(
  resources: string[],
  expected: import('../../../packages/data/src/index.js').DataScope,
) {
  const plugins = new Context();
  await plugins.use(shellPlugin);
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
