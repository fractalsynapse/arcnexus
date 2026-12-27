import { taskIdentity } from './investigation.js';
import { commandStack, taskCommands } from './task-commands.js';
import { approvedGuide } from './architecture-edits.js';
import { collaborationResumeContext } from './task-records.js';

import type { Agent } from '../../agent/src/index.js';
import {
  documentScope,
  type ActivitySelection,
  type AgentInspection,
  type TaskContext,
} from '../../architecture/src/index.js';
import type { CompletedRefinementRound } from '../../workflow/src/index.js';
import { candidateDiff, git } from './git.js';
import { verifyNativeGuidance } from './host-config.js';
import type { HostTask } from './index.js';
import { callerRevision, ResearchInbox } from './research.js';
import { Clarifications } from './clarifications.js';
import { ActivationTools } from './activation-tools.js';
import { isDeepStrictEqual } from 'node:util';
import type { TaskActivation } from './project-turns.js';
import { guestWorkspace } from './check-sandbox.js';
import { compactedActivityContext, retainedEvidence } from './context-evidence.js';
import { claimedTurn } from './project-turns.js';
import { NativeObservation } from './native-observation.js';

type ActivityData = Omit<TaskContext, 'worktree'>;
export type ContextRefresh = (input: ActivityData) => Promise<ActivityData>;

/** Activate and resume an actor with the captured workspace and native request builder. */
export function activateActor(
  task: HostTask,
  agent: Agent,
  selection: ActivitySelection,
  data: ActivityData,
  signal: AbortSignal,
  refresh?: ContextRefresh,
) {
  if (data.capturedDocumentation)
    return activateCapturedDocuments(task, agent, selection, data, signal);
  const { capture } = task;
  if (!task.worktree && git(capture.source.root, 'rev-parse', 'HEAD') !== capture.source.revision)
    task.planningWorkspace(signal);
  const worktree = task.worktree ?? capture.source.root;
  verifyNativeGuidance(capture, worktree);
  const diff =
    task.branch && selection.activity === 'review'
      ? task.store('activity.diff', candidateDiff(worktree, task.config.capture.source.revision))
      : undefined;
  const evidence = diff ? [...(data.evidence ?? []), diff] : data.evidence;
  const inbox = new ResearchInbox(
    task,
    actorInvoker(task, agent, selection, signal, refresh),
    signal,
  );
  const revision = callerRevision(task, selection);
  return new Clarifications(task, selection, signal, revision).run({ ...data, evidence }, (input) =>
    inbox.run(selection, input),
  );
}

/** Run the recommendation against pinned Git objects without reading the candidate. */
async function activateCapturedDocuments(
  task: HostTask,
  agent: Agent,
  selection: ActivitySelection,
  data: ActivityData,
  signal: AbortSignal,
) {
  const worktree = task.capture.source.root;
  const context = { ...data, worktree, goal: task.goal };
  return agent.activate(
    { capture: task.capture, selection, task: transportContext(task, context) },
    (view, cancellation) => invokeCodex(task, view, context, cancellation),
    signal,
  );
}

/** Refresh only the returning original caller while preserving inbox-owned answer enrichment. */
function actorInvoker(
  task: HostTask,
  agent: Agent,
  original: ActivitySelection,
  signal: AbortSignal,
  refresh?: ContextRefresh,
) {
  let invoked = false;
  let observed = task.evidence.length;
  return async (selection: ActivitySelection, input: ActivityData) => {
    const caller =
      selection.component === original.component && selection.activity === original.activity;
    const current = caller && invoked && refresh ? await refresh(input) : input;
    const context = invocationContext(task, current, invoked ? observed : undefined);
    const component = task.capture.components[selection.component];
    if (component?.activityFlow?.reflection === selection.activity) {
      const role = component.activities[selection.activity]?.role;
      if (role) context.goal = task.capture.roles[role]?.purpose ?? context.goal;
    }
    observed = task.evidence.length;
    if (caller) invoked = true;
    const reply = await agent.activate(
      { capture: task.capture, selection, task: transportContext(task, context) },
      (view, cancellation) => invokeCodex(task, view, context, cancellation),
      signal,
    );
    return reply;
  };
}

/** Preserve explicit initial input and add current indexed history only when resuming an actor. */
function invocationContext(task: HostTask, current: ActivityData, observed?: number): TaskContext {
  const worktree = task.worktree ?? task.capture.source.root;
  const context = {
    ...current,
    goal: activationGoal(task, current),
    worktree,
    investigation: taskIdentity(task, worktree),
  };
  const retained = completedRoundContext(task, context.assignment);
  const collaboration = collaborationResumeContext(task);
  context.assignment = collaboration
    ? {
        ...(typeof retained.assignment === 'object' && retained.assignment
          ? retained.assignment
          : { instructions: retained.assignment }),
        collaboration,
      }
    : retained.assignment;
  context.assignment = compactedActivityContext(task, context.assignment);
  context.evidence = [...new Set([...(context.evidence ?? []), ...retained.evidence])];
  if (observed !== undefined)
    context.evidence = [
      ...new Set([
        ...(context.evidence ?? []),
        ...retainedEvidence(task),
        ...task.evidence.slice(observed),
      ]),
    ];
  return context;
}

/** Add compact round references and readable registered sources to the prepared observation. */
function completedRoundContext(task: HostTask, assignment: unknown) {
  const rounds = task.journal.completedRounds().flatMap((event) => {
    const { completedRound: round } = event.observation as {
      completedRound?: CompletedRefinementRound;
    };
    return typeof round?.report === 'string' && task.journal.artifactRecorded(round.report)
      ? [{ invocation: round.invocation, round: round.round, report: round.report }]
      : [];
  });
  const instructions =
    typeof assignment === 'object' && assignment !== null
      ? assignment
      : assignment === undefined
        ? {}
        : { instructions: assignment };
  const timelines = [task.parent?.timeline, task.timeline].filter((path) => path !== undefined);
  return {
    assignment: rounds.length ? { ...instructions, completedRounds: rounds } : assignment,
    evidence: [...rounds.map(({ report }) => report), ...timelines],
  };
}

/** Scope an actor's instructions without changing the task's canonical retry identity. */
function activationGoal(task: HostTask, { readOnly, goal }: ActivityData) {
  const approved = readOnly ? approvedGuide(task, 'verified-history') : task.guide;
  return approved?.proposal.purpose ?? goal ?? task.goal;
}

/** Store a host-generated response schema next to the protected transcript. */
async function invokeCodex(
  task: HostTask,
  view: AgentInspection,
  input: TaskContext,
  signal: AbortSignal,
) {
  const actions = new ActivationTools(task, view, input, signal);
  const server = await taskEndpoint(task, view, actions, input, signal);
  const reply = await claimedTurn(
    task,
    server,
    input,
    signal,
    async (turn) => {
      const url = await server.start(task.config.harness?.mcpSocketDirectory, turn.path);
      const observation = new NativeObservation(task, turn.view, input);
      actions.activation = observation.activation;
      try {
        return await observation.run(outputFile(task, view), url, signal, turn.conversation);
      } catch (error) {
        if (signal.aborted || !actions.requestedHandoff) throw error;
        await turn.discard?.();
        return undefined;
      }
    },
    server.validate,
    () => actions.requestedHandoff,
  );
  return actions.finish(reply);
}

async function taskEndpoint(
  task: HostTask,
  view: AgentInspection,
  actions: ActivationTools,
  input: TaskContext,
  signal: AbortSignal,
) {
  const open = task.config.projectTools;
  if (!open) throw new Error('Missing authenticated project tools');
  const { documents } = documentScope(input);
  const { grants } = task.capture.inspect(view.component, view.activity, documents);
  const prepare =
    task.worktree && !documents ? () => taskCommands(task, task, grants, signal, view) : undefined;
  const endpoint = await open(
    view,
    {
      prepare,
      stack: task.worktree && !documents ? commandStack(task, task.worktree) : undefined,
      task: input,
      signal,
      worktree: input.worktree!,
      reviewExecution: attachedReview(task, view),
      ...(task.capture !== task.config.capture && { adoption: task }),
      bindServices: () => actions.commands(),
    },
    recordTools(task, view),
  );
  return matchingEndpoint(view, endpoint);
}

async function matchingEndpoint(
  view: AgentInspection,
  endpoint: Awaited<ReturnType<TaskActivation>>,
) {
  if (!isDeepStrictEqual(view, endpoint.view)) {
    await endpoint.close();
    throw new Error('Project activation differs from captured request');
  }
  return endpoint;
}

function recordTools(task: HostTask, view: AgentInspection): Parameters<TaskActivation>[2] {
  return (name, refusal, event) => {
    const source = task.store('mcp-observation.json', JSON.stringify({ name, refusal, ...event }));
    task.note(
      {
        operation: {
          component: view.component,
          activity: view.activity,
          name,
          refusal,
          call: event?.call,
          parentCall: event?.parentCall,
          phase: event?.phase,
          durationMs: event?.durationMs,
          source,
        },
      },
      event,
    );
  };
}

function outputFile(task: HostTask, view: AgentInspection) {
  const { outputSchema } = view.request.options;
  if (outputSchema) return task.store('codex-output-schema.json', JSON.stringify(outputSchema));
}

/** App Server operates inside the worker, while a direct subprocess requires its real issue directory. */
function transportContext(task: HostTask, context: TaskContext) {
  return task.config.harness ? { ...context, worktree: guestWorkspace } : context;
}

function attachedReview(task: HostTask, view: AgentInspection) {
  const verifier = task.capture.project.verifier;
  if (task.parent && verifier?.component === view.component && verifier.activity === view.activity)
    return task.taskID;
}
