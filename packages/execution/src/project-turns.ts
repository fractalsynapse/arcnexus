export type { CodexHarness } from './codex-harness.js';
import type {
  ActivityAuthority,
  ActivityInspection,
  ActivitySelection,
  TaskContext,
} from '../../architecture/src/index.js';
import type { CodexActivation, CodexHarness } from './codex-harness.js';
import {
  correctionTurn,
  withResponseCorrections,
  withTaskConversations,
} from './correction-turns.js';
import type { claimedProjectTools } from './project-tools.js';
import { guestWorkspace } from './check-sandbox.js';

type Task = Omit<TaskContext, 'worktree'>;
type Observe = Parameters<typeof claimedProjectTools>[3];
type Transport = Pick<CodexActivation, 'log' | 'executable'> &
  Omit<CodexActivation['tools'], 'url'>;
export type ProjectEndpoint = Awaited<ReturnType<typeof claimedProjectTools>> & {
  view: ActivityInspection;
  validate(): Promise<void>;
};
type Open = (
  selection: ActivitySelection,
  input: Task,
  observe: Observe,
) => Promise<ProjectEndpoint>;
export type ProjectTurn = (
  selection: ActivitySelection,
  input: Task,
  transport: Transport,
  observe: Observe,
) => Promise<unknown>;

interface Session {
  capture: ActivityAuthority;
  config: { harness: CodexHarness };
  signal: AbortSignal;
  open: Open;
}

/** A receipt may retain a model thread, never the preceding activity's listener or database login. */
export async function withProjectTurns<T>(
  session: Session,
  work: (run: ProjectTurn) => Promise<T>,
) {
  return withTaskConversations(() => withResponseCorrections(() => sequence(session, work)));
}

async function sequence<T>(session: Session, work: (run: ProjectTurn) => Promise<T>) {
  let active: Promise<unknown> | undefined;
  let closed = false;
  let validate: ProjectEndpoint['validate'] | undefined;
  const next: ProjectTurn = async (selection, input, transport, observe) => {
    session.signal.throwIfAborted();
    await validate?.();
    const endpoint = await session.open(selection, input, observe);
    validate ??= endpoint.validate;
    const run = (turn: Turn) => send(session, endpoint, turn, transport);
    return claimedTurn(session, endpoint, input, session.signal, run, validate);
  };
  const run: ProjectTurn = (...args) => {
    if (closed || active) return Promise.reject(new Error('Project turn outside active sequence'));
    active = next(...args).finally(() => {
      active = undefined;
    });
    return active;
  };
  try {
    return await work(run);
  } finally {
    closed = true;
    await active;
  }
}

type Turn = Awaited<ReturnType<typeof correctionTurn<ActivityInspection>>>;

/** Drain the tools and recheck the claim before handing a completed answer to its caller. */
export async function claimedTurn(
  session: Parameters<typeof correctionTurn>[0],
  endpoint: ProjectEndpoint,
  input: Task,
  signal: AbortSignal,
  run: (turn: Turn) => Promise<unknown>,
  validate = endpoint.validate,
  pending?: () => boolean,
) {
  let turn: Turn | undefined;
  try {
    const result = await (async () => {
      await validate();
      signal.throwIfAborted();
      if (pending?.()) return;
      turn = await correctionTurn(session, endpoint.view, { ...input, worktree: guestWorkspace });
      return run(turn);
    })().finally(() => endpoint.close());
    await validate();
    signal.throwIfAborted();
    return result;
  } catch (error) {
    await turn?.discard?.();
    throw error;
  }
}

async function send(
  { signal, config: { harness } }: Session,
  endpoint: ProjectEndpoint,
  turn: Turn,
  { executable, log, ...tools }: Transport,
) {
  const url = await endpoint.start(harness.mcpSocketDirectory, turn.path);
  const provider = turn.conversation ?? harness;
  return provider.activate({ executable, log, view: turn.view, tools: { ...tools, url }, signal });
}

type Binding = Parameters<typeof claimedProjectTools>[2];
export type TaskActivation = (
  selection: ActivitySelection,
  runtime: Omit<Binding, 'scope' | 'validate' | 'openAnalyst' | 'services'> & {
    task: Task;
    reviewExecution?: string;
    adoption?: import('./index.js').HostTask;
    bindServices?(selection: ActivitySelection, task: Task): Binding['services'];
  },
  observe: Observe,
) => Promise<ProjectEndpoint>;
