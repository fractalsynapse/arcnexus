import { verifyActivityCommands } from '../../../packages/verification/src/index.js';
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
import {
  guestWorkspace,
  claimedProjectTools,
  withProjectTurns,
  type ProjectTurn,
  type ProjectEndpoint,
  type CodexHarness,
} from '../../../packages/execution/src/index.js';
import { shellPlugin } from '../../../packages/shell/src/index.js';
import { dataPlugin } from '../../../packages/data/src/index.js';

type Assignment = Parameters<typeof hostedAnalystPlugin>[1] & { directory: string };
type Inputs = Parameters<typeof claimedProjectTools>;
type Task = Omit<TaskContext, 'worktree'>;
type Runtime = { task: Task } & Omit<Inputs[2], 'scope' | 'validate' | 'openAnalyst'>;
type TurnRuntime = Omit<Runtime, 'task' | 'services'> & {
  bindServices?(selection: ActivitySelection, task: Task): Runtime['services'];
};
declare module 'cordis' {
  interface Context {
    hostedTools: {
      verify(
        selection: ActivitySelection,
        runtime: Omit<Parameters<typeof verifyActivityCommands>[2], 'validate'>,
        history: Parameters<typeof verifyActivityCommands>[3],
      ): ReturnType<typeof verifyActivityCommands>;
      withTurns<T>(
        harness: CodexHarness,
        runtime: TurnRuntime,
        work: (run: ProjectTurn) => Promise<T>,
      ): Promise<T>;
      inspect(selection: ActivitySelection, task?: Task): ActivityInspection;
      activate(
        selection: ActivitySelection,
        runtime: Runtime,
        observe: Inputs[3],
      ): Promise<ProjectEndpoint>;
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
  const activate = activation(agent, readers, capture);
  return {
    activate,
    inspect(selection, task) {
      return agent.inspectActivity(capture(), selection, prepare(task));
    },
    verify: verification(readers, capture),
    withTurns(harness, runtime, work) {
      const { bindServices, ...assigned } = runtime;
      const open = activation(agent, readers, capture, bindServices);
      return withProjectTurns(
        {
          capture: capture(),
          config: { harness },
          signal: assigned.signal,
          open: (selection, task, observe) =>
            open(selection, { ...assigned, task, services: undefined }, observe),
        },
        work,
      );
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

function activation(
  agent: Agent,
  readers: Context,
  capture: () => ActivityAuthority,
  bindServices?: TurnRuntime['bindServices'],
): Context['hostedTools']['activate'] {
  return async ({ component, activity }, { task, ...runtime }, observe) => {
    const authority = capture();
    const selection = { authority, component, activity, documents: !!task.capturedDocumentation };
    const binding = await readers.hostedAnalyst.bind(selection);
    const execute = async (view: ActivityInspection) => {
      const plugins = await parsers(
        authority.inspect(component, activity, selection.documents).grants.resources,
        binding.scope,
      );
      const services = selection.documents
        ? undefined
        : bindServices
          ? bindServices({ component, activity }, task)
          : runtime.services;
      const input = { ...runtime, ...binding, services };
      const endpoint = await claimedProjectTools(plugins, selection, input, observe);
      return Object.assign(endpoint, { view, validate: binding.validate });
    };
    return agent.activateActivity(authority, selection, prepare(task), execute, runtime.signal);
  };
}

function prepare(task?: Task) {
  return { ...task, worktree: guestWorkspace };
}

function verification(
  readers: Context,
  capture: () => ActivityAuthority,
): Context['hostedTools']['verify'] {
  return async ({ component, activity }, runtime, history) => {
    const authority = capture();
    const selection = { authority, component, activity };
    const { validate } = await readers.hostedAnalyst.bind(selection);
    const result = await verifyActivityCommands(
      authority,
      selection,
      { ...runtime, validate },
      history,
    );
    return result;
  };
}
