import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { AgentInspection, TaskContext } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import type { CodexConversation } from './codex-harness.js';

const current = new AsyncLocalStorage<CorrectionTurns>();

/** Keep the managed thread only within one caller's validation loop, never across dispatch. */
export async function withResponseCorrections<T>(run: () => Promise<T>): Promise<T> {
  await current.getStore()?.close();
  const turns = new CorrectionTurns();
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
      conversation: undefined,
    }
  );
}

type Binding = {
  task: HostTask;
  key: string;
  conversation: CodexConversation;
  path: string;
  capture: HostTask['capture'];
  harness: HostTask['config']['harness'];
};

/** Retain only the compatible binding for the current response validation loop. */
class CorrectionTurns {
  private binding?: Binding;

  /** Dispose the thread before the next activity opens a different endpoint. */
  async close() {
    const binding = this.binding;
    this.binding = undefined;
    await binding?.conversation.close();
  }

  /** Reopen the receipt-local MCP socket with a fresh activity handler on each turn. */
  async prepare(task: HostTask, view: AgentInspection, input: TaskContext) {
    const { harness } = task.config;
    const { stable, repair } = splitAssignment(input);
    const key = JSON.stringify([task.capture.source.revision, activityBinding(view), stable]);
    const { options } = view.request;
    const prior = this.binding;
    if (
      prior &&
      repair &&
      prior.task === task &&
      prior.capture === task.capture &&
      prior.harness === harness &&
      prior.key === key
    ) {
      const request = { options, input: JSON.stringify(repair) };
      return { view: { ...view, request }, path: prior.path, conversation: prior.conversation };
    }
    await this.close();
    if (!harness?.mcpSocketDirectory || !harness.conversation) return;
    const conversation = harness.conversation();
    const path = '/' + randomUUID();
    this.binding = { task, key, conversation, path, capture: task.capture, harness };
    return { view, path, conversation };
  }
}

/** Match the captured actor and all resolved options, including tool and model selections. */
export function activityBinding({ actor, component, activity, request }: AgentInspection) {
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
