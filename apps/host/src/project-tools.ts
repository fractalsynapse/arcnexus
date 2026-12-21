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
  approvedActivityAuthority,
  guestWorkspace,
  claimedProjectTools,
  projectParsers,
  withProjectTurns,
  type ProjectTurn,
  type TaskActivation,
  type CodexHarness,
} from '../../../packages/execution/src/index.js';

type Assignment = Parameters<typeof hostedAnalystPlugin>[1] & { directory: string };
type Task = Omit<TaskContext, 'worktree'>;
type TurnRuntime = Omit<Parameters<TaskActivation>[1], 'task'>;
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
      activate: TaskActivation;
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
      return withProjectTurns(
        {
          capture: capture(),
          config: { harness },
          signal: runtime.signal,
          open: (selection, task, observe) => activate(selection, { ...runtime, task }, observe),
        },
        work,
      );
    },
  };
}

function activation(
  agent: Agent,
  readers: Context,
  capture: () => ActivityAuthority,
): Context['hostedTools']['activate'] {
  return async (activitySelection, inputRuntime, observe) => {
    const { task, bindServices, adoption, reviewExecution, ...runtime } = inputRuntime;
    const { component, activity } = activitySelection;
    const launch = capture();
    const authority = adoption ? approvedActivityAuthority(adoption, launch) : launch;
    const selection = { authority, component, activity, documents: !!task.capturedDocumentation };
    // The reader remains fenced by the original claim and its exact analytical grants.
    const original = { ...selection, authority: launch };
    const binding = await readers.hostedAnalyst.bind(original, reviewExecution);
    const execute = async (view: ActivityInspection) => {
      const plugins = await projectParsers(
        authority.inspect(component, activity, selection.documents).grants.resources,
        binding.scope,
      );
      await binding.validate();
      const services = selection.documents ? undefined : bindServices?.(activitySelection, task);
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
