import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { AgentInspection, TaskContext } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import type { CodexConversation } from './codex-harness.js';

const current = new AsyncLocalStorage<CorrectionTurns>();

type Assignment = { id: string; owner: string };

/** Limit cross-activity continuity to one execution of the named milestone. */
export function withStewardContribution<T>(assignment: Assignment, run: () => Promise<T>) {
  return scopedTurns(run, assignment);
}

/** Keep the managed thread only within one caller's validation loop, never across dispatch. */
export async function withResponseCorrections<T>(
  run: () => Promise<T>,
  assignment?: Assignment,
): Promise<T> {
  if (assignment && current.getStore()?.assignment === assignment) return run();
  return scopedTurns(run);
}

async function scopedTurns<T>(run: () => Promise<T>, assignment?: Assignment): Promise<T> {
  await current.getStore()?.close();
  const turns = new CorrectionTurns(assignment);
  try {
    return await current.run(turns, run);
  } finally {
    await turns.close();
  }
}

/** Select the real wire request after resolving the complete current activity and tool grants. */
export async function correctionTurn(task: HostTask, view: AgentInspection, input: TaskContext) {
  return (
    (await current.getStore()?.prepare(task, view, input)) ?? {
      view,
      path: undefined,
      relay: false,
      conversation: undefined,
    }
  );
}

type Binding = {
  task: HostTask;
  key: string;
  scope: string;
  activity: string;
  conversation: CodexConversation;
  path: string;
  capture: HostTask['capture'];
  harness: HostTask['config']['harness'];
};

/** Retain only the compatible binding for the current response validation loop. */
class CorrectionTurns {
  private binding?: Binding;

  /** Non-steward validation loops receive no cross-activity binding. */
  constructor(readonly assignment?: Assignment) {}

  /** A selection outside the current accountable milestone has no contribution relay. */
  private matches(view: AgentInspection, input: TaskContext) {
    return (
      !!this.assignment &&
      view.actor === 'steward' &&
      view.component === this.assignment.owner &&
      (input.milestone as { id?: string } | undefined)?.id === this.assignment.id &&
      !input.readOnly &&
      !input.capturedDocumentation
    );
  }

  /** Dispose the thread before the next activity opens a different endpoint. */
  async close() {
    const binding = this.binding;
    this.binding = undefined;
    await binding?.conversation.close();
  }

  /** Reopen the receipt-local MCP socket with a fresh activity handler on each turn. */
  async prepare(task: HostTask, view: AgentInspection, input: TaskContext) {
    const { harness } = task.config;
    const relay = this.matches(view, input);
    const prior = this.binding;
    const { stable, repair } = splitAssignment(input);
    const key = JSON.stringify([task.capture.source.revision, activityBinding(view), stable]);
    const scope = relay ? contributionKey(task, view, input) : '';
    if (
      prior &&
      prior.task === task &&
      prior.capture === task.capture &&
      prior.harness === harness &&
      scope === prior.scope
    ) {
      const { path, conversation } = prior;
      if (repair && prior.key === key) {
        const request = { options: view.request.options, input: JSON.stringify(repair) };
        return { view: { ...view, request }, path, conversation, relay };
      }
      if (relay && !repair && prior.activity !== view.activity) {
        this.binding = { ...prior, key, activity: view.activity };
        const request = { ...view.request, input: view.continuedInput?.() ?? view.request.input };
        return { view: { ...view, request }, path, conversation, relay };
      }
    }
    return this.open(task, view, key, scope);
  }

  /** Incompatible turns start with the full inspection and a new socket. */
  private async open(task: HostTask, view: AgentInspection, key: string, scope: string) {
    await this.close();
    const { harness } = task.config;
    const relay = !!scope;
    if (!harness?.mcpSocketDirectory || !harness.conversation) return;
    const conversation = harness.conversation(relay);
    const path = '/' + randomUUID();
    this.binding = {
      task,
      key,
      scope,
      activity: view.activity,
      conversation,
      path,
      capture: task.capture,
      harness,
    };
    return { view, path, conversation, relay };
  }
}

function contributionKey(task: HostTask, view: AgentInspection, input: TaskContext) {
  const profile = task.capture.components[view.component]?.activities[view.activity]?.profile;
  return JSON.stringify([
    task.capture.source.revision,
    profile,
    activityBinding(view, true),
    input.goal,
    input.acceptance,
  ]);
}

/** Match the captured actor and all resolved options, including tool and model selections. */
export function activityBinding(
  { actor, component, activity, request }: AgentInspection,
  relay = false,
) {
  if (relay) {
    const { tools: _tools, outputSchema: _schema, ...fixed } = request.options;
    return [actor, component, fixed];
  }
  return [actor, component, activity, request.options];
}

function splitAssignment({ assignment, evidence, ...context }: TaskContext) {
  if (!assignment || typeof assignment !== 'object')
    return { stable: { context, fields: assignment ?? {} }, repair: undefined };
  const {
    diagnostic,
    responseRepair,
    correctionSchema,
    citationRepair,
    feedback,
    previousResponse: _previousResponse,
    ...fields
  } = assignment as Record<string, unknown>;
  const plan =
    feedback &&
    typeof feedback === 'object' &&
    'kind' in feedback &&
    feedback.kind === 'plan-repair'
      ? feedback
      : undefined;
  const stable = {
    context,
    fields,
    feedback: plan ? ('original' in plan ? plan.original : undefined) : feedback,
  };
  const repair =
    diagnostic || responseRepair || citationRepair || plan
      ? { diagnostic, responseRepair, correctionSchema, citationRepair, feedback: plan, evidence }
      : undefined;
  return { stable, repair };
}
