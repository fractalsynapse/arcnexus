import { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentInspection, TaskContext } from '../../architecture/src/index.js';
import type { HostTask } from './index.js';
import type { CodexObservation } from './codex-events.js';
import { codexExecHarness } from './codex.js';
import type { CodexHarness } from './codex-harness.js';
import { git } from './git.js';

/** Correlate one real provider invocation with its complete request, events and measured duration. */
export class NativeObservation {
  readonly activation: string;
  readonly stderr: string;
  private readonly start = performance.now();

  /** Retain the exact resolved request and attribution before any provider process starts. */
  constructor(
    private readonly task: HostTask,
    private readonly view: AgentInspection,
    input: TaskContext,
  ) {
    const request = task.store('native-request.json', JSON.stringify(view.request, null, 2));
    const milestone = input.milestone as { id?: string; step?: { activity?: string } } | undefined;
    this.activation = task.artifact('codex.jsonl');
    this.stderr = task.artifact('codex.stderr.log');
    task.note({
      nativeStarted: {
        ...actorAttribution(task, view),
        activation: this.activation,
        request,
        stderr: this.stderr,
        workspace:
          task.branch && task.worktree ? git(task.worktree, 'rev-parse', 'HEAD') : undefined,
        milestone: milestone?.id,
        assignment: input.readOnly ? milestone?.id : undefined,
        orderedActivity: Boolean(
          milestone?.id && !input.readOnly && milestone.step?.activity === view.activity,
        ),
      },
    });
  }

  /** Persist the complete exposed event before forwarding its durable identity to observers. */
  record(event: CodexObservation) {
    const source =
      event.kind === 'invocation'
        ? this.task.store('native-invocation.json', JSON.stringify(event, null, 2))
        : event.kind === 'stderr'
          ? this.stderr
          : this.activation;
    this.task.note(
      {
        nativeEvent: {
          activation: this.activation,
          kind: event.kind,
          source,
          ...(event.kind === 'event' ? { event: eventMetadata(event.event) } : {}),
        },
      },
      event,
    );
  }

  /** Run the provider once and retain its terminal measurement even when execution fails. */
  async run(
    schema: string | undefined,
    url: string,
    signal: AbortSignal,
    harness: CodexHarness = this.task.config.harness ?? codexExecHarness,
  ) {
    let failure: unknown;
    try {
      return await harness.activate({
        executable: this.task.config.executable,
        view: this.view,
        log: this.activation,
        signal,
        tools: {
          schema,
          url,
          stderr: this.stderr,
          observe: AsyncLocalStorage.bind((event: CodexObservation) => this.record(event)),
        },
      });
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      this.finish(failure);
    }
  }

  /** Preserve actual duration and failure without turning an interrupted invocation into success. */
  private finish(failure?: unknown) {
    this.task.retainArtifact(this.activation);
    this.task.retainArtifact(this.stderr);
    this.task.note({
      nativeFinished: {
        activation: this.activation,
        stderr: this.stderr,
        durationMs: performance.now() - this.start,
        ...(failure === undefined
          ? {}
          : { failure: failure instanceof Error ? failure.message : String(failure) }),
      },
    });
  }
}

/** Retain complete exposed messages and compact tool references on the ordered journal. */
function eventMetadata(event: unknown) {
  if (!event || typeof event !== 'object') return undefined;
  const value = event as {
    type?: unknown;
    usage?: unknown;
    firstInference?: unknown;
    threadId?: string;
    ordinal?: number;
    previousModel?: string;
    model?: string;
    requested?: string;
    item?: NativeItem;
  };
  return {
    type: value.type,
    usage: value.usage,
    firstInference: value.firstInference,
    ...(value.type === 'thread.model' && {
      threadId: value.threadId,
      ordinal: value.ordinal,
      previousModel: value.previousModel,
      model: value.model,
      requested: value.requested,
    }),
    ...(value.item ? { item: itemMetadata(value.item) } : {}),
  };
}

interface NativeItem {
  id?: unknown;
  type?: unknown;
  text?: unknown;
  phase?: unknown;
  delta?: unknown;
  tool?: unknown;
  status?: unknown;
  exit_code?: unknown;
}

function itemMetadata(item: NativeItem) {
  return {
    id: item.id,
    type: item.type,
    ...(item.type === 'agent_message' && typeof item.text === 'string' && { text: item.text }),
    ...(item.type === 'agent_message' && typeof item.delta === 'string' && { delta: item.delta }),
    ...(typeof item.phase === 'string' && { phase: item.phase }),
    ...(item.type === 'mcp_tool_call' && typeof item.tool === 'string' && { tool: item.tool }),
    ...(typeof item.status === 'string' && { status: item.status }),
    ...(typeof item.exit_code === 'number' && { exit_code: item.exit_code }),
  };
}

/** Name the actual selected profile and model without duplicating the complete retained request. */
function actorAttribution(task: HostTask, view: AgentInspection) {
  const profile = task.capture.components[view.component]?.activities[view.activity]?.profile;
  const pricing = profile ? task.capture.profiles?.[profile]?.pricing : undefined;
  return {
    role: view.actor,
    conversation: view.conversation,
    component: view.component,
    activity: view.activity,
    profile,
    ...(pricing && pricing.model === view.request.options.model ? { pricing } : {}),
    model: view.request.options.model,
    reasoning: view.request.options.modelReasoningEffort,
    inputBytes: Buffer.byteLength(view.request.input, 'utf8'),
    revision: task.capture.source.revision,
    nodeVersion: process.version,
  };
}
