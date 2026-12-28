import { activityActor } from '../../architecture/src/index.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type {
  ActivityInspection,
  ActivityAuthority,
  AgentInspection,
  TaskContext,
} from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import type { CodexConversation } from './codex-harness.js';

type View = AgentInspection | ActivityInspection;
type TurnTask = {
  capture: HostTask['capture'] | ActivityAuthority;
  config: Pick<HostTask['config'], 'harness'>;
};
const current = new AsyncLocalStorage<CorrectionTurns>();

const named = new AsyncLocalStorage<Map<string, CorrectionTurns>>();

/** Keep idle named threads only until the current task exits, including on cancellation. */
export async function withTaskConversations<T>(run: () => Promise<T>) {
  const groups = new Map<string, CorrectionTurns>();
  try {
    return await named.run(groups, run);
  } finally {
    await Promise.all([...groups.values()].map((group) => group.close()));
  }
}

const verification = new AsyncLocalStorage<(checking: boolean) => void>();

/** Only the post-review Host path can lend its dispatch position. The agent lease is independent. */
export async function duringVerification<T>(work: () => Promise<T>) {
  const notify = verification.getStore();
  notify?.(true);
  try {
    return await work();
  } finally {
    notify?.(false);
  }
}

type Assignment = { id: string; owner: string };

export function currentAssignment() {
  return current.getStore()?.assignment?.id;
}

/** Limit cross-activity continuity to one execution of the named milestone. */
export function withStewardContribution<T>(
  assignment: Assignment,
  run: () => Promise<T>,
  checking?: (active: boolean) => void,
) {
  const execute = () => scopedTurns(run, assignment);
  const start = () => (named.getStore() ? execute() : withTaskConversations(execute));
  return checking ? verification.run(checking, start) : start();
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
export async function correctionTurn<T extends View>(task: TurnTask, view: T, input: TaskContext) {
  const selected = selectGroup(task, view, input) ?? current.getStore();
  const turn = await selected?.prepare(task, view, input);
  if (turn) return { ...turn, discard: () => selected?.close() };
  return { view, path: undefined, relay: false, conversation: undefined, discard: undefined };
}

function selectGroup(task: TurnTask, view: View, input: TaskContext) {
  const groups = named.getStore();
  if (!groups || !view.conversation || input.capturedDocumentation) return;
  const component = task.capture.components[view.component];
  const milestone = (input.milestone as { id?: string } | undefined)?.id ?? input.milestone;
  const reflection = component?.activityFlow?.reflection === view.activity;
  if (input.readOnly && !reflection) return;
  const source = reflection
    ? (input.assignment as { origin?: { activity: string } })?.origin?.activity
    : view.activity;
  const reviewer =
    !!source &&
    activityActor(task.capture.project, { component: view.component, activity: source }) ===
      'reviewer';
  const candidate = reviewer ? (input.assignment as { candidate?: unknown })?.candidate : undefined;
  const key = JSON.stringify([
    view.component,
    view.actor === 'director' ? undefined : milestone,
    reviewer ? source : undefined,
    candidate,
    view.conversation,
  ]);
  let group = groups.get(key);
  if (!group) {
    group = new CorrectionTurns(undefined, true);
    groups.set(key, group);
  }
  return group;
}

type Binding = {
  task: TurnTask;
  key: string;
  scope: string;
  activity: string;
  continuation: AgentInspection['continuation'];
  conversation: CodexConversation;
  path: string;
  capture: TurnTask['capture'];
  harness: HostTask['config']['harness'];
};

/** Retain only the compatible binding for the current response validation loop. */
class CorrectionTurns {
  private binding?: Binding;

  /** Non-steward validation loops receive no cross-activity binding. */
  constructor(
    readonly assignment?: Assignment,
    private readonly grouped = false,
  ) {}

  /** A selection outside the current accountable milestone has no contribution relay. */
  private matches(view: View, input: TaskContext) {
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
  async prepare<T extends View>(task: TurnTask, view: T, input: TaskContext) {
    const { harness } = task.config;
    const relay = this.grouped || this.matches(view, input);
    const prior = this.binding;
    const { stable, repair } = splitAssignment(input);
    const key = JSON.stringify([task.capture.source.revision, activityBinding(view), stable]);
    const scope = relay ? contributionKey(task, view, input, this.grouped) : '';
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
      if (relay && !repair && (this.grouped || prior.activity !== view.activity)) {
        const request = continuationRequest(prior, view);
        this.binding = { ...prior, key, activity: view.activity, continuation: view.continuation };
        return { view: { ...view, request }, path, conversation, relay };
      }
    }
    return this.open(task, view, key, scope);
  }

  /** Incompatible turns start with the full inspection and a new socket. */
  private async open<T extends View>(task: TurnTask, view: T, key: string, scope: string) {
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
      continuation: view.continuation,
      conversation,
      path,
      capture: task.capture,
      harness,
    };
    return { view, path, conversation, relay };
  }
}

/** Only a compatible live thread has a baseline for differential inputs. */
function continuationRequest(prior: Binding, view: View) {
  if (!prior.continuation || !view.continuation) return view.request;
  return { ...view.request, input: view.continuation.after(prior.continuation) };
}

function contributionKey(task: TurnTask, view: View, input: TaskContext, grouped: boolean) {
  const profile = task.capture.components[view.component]?.activities[view.activity]?.profile;
  return JSON.stringify([
    task.capture.source.revision,
    grouped ? undefined : profile,
    activityBinding(view, true),
    input.goal,
    input.acceptance,
  ]);
}

/** Match the captured actor and all resolved options, including tool and model selections. */
export function activityBinding(
  { actor, component, activity, request, conversation }: View,
  relay = false,
) {
  if (relay && conversation) {
    const { workingDirectory, webSearchMode } = request.options;
    return [actor, component, conversation, workingDirectory, webSearchMode];
  }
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
