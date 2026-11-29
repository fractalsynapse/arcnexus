import {
  objectiveReviewLabel,
  objectiveReviewReady,
} from '../../../../packages/planner/src/objective-review.js';
import { architectureReviewLabel } from '../../../../packages/architecture/src/review.js';
import type { ArchitectureReviewDecision } from '../../../../packages/architecture/src/review.js';
import type { WorkflowReview } from '../../../../packages/coordination/src/workflow-review.js';
import type { TimelineFrame } from './timeline-stream.js';
import { AttemptWindow } from '../../../../packages/coordination/src/attempt-window.js';
import { recordedPullReference } from '../../../../packages/coordination/src/execution-resources.js';

export type CheckResult = { id: string; status?: number | string; diagnostic?: string };
export type Question = {
  scope?: string;
  question: string;
  answer?: string;
  evidence?: string;
  review?: WorkflowReview;
};

export type TimelineEntry = {
  key: string;
  timestamp: string | null;
  message?: string;
  finalResponse?: { timestamp: string | null };
  question?: Question;
  actor?: ActivityAttribution;
  operations: Operation[];
};

export interface ActivityAttribution {
  component: string;
  activity: string;
}

type ObservedActor = Partial<ActivityAttribution>;
type MessageOrQuestion = Pick<TimelineEntry, 'message' | 'question' | 'actor'>;

export interface Operation {
  key: string;
  sequence: string;
  label: string;
  state?: string;
  tool?: string;
  check?: CheckResult;
  actor?: ActivityAttribution;
}

type Observation = {
  phase?: string;
  message?: string;
  onboardingSelection?: { drafts: { title: string }[] };
  nativeStarted?: ObservedActor & { activation: string };
  nativeFinished?: { activation: string; failure?: unknown };
  nativeEvent?: {
    activation?: string;
    event?: {
      type?: string;
      item?: {
        id?: string;
        type?: string;
        tool?: string;
        text?: string;
        status?: string;
        exit_code?: number;
      };
    };
  };
  operation?: ObservedActor & { name?: string; call?: string; phase?: string };
  scope?: { owner?: string; activity?: string };
  actor?: ObservedActor;
  check?: CheckResult;
  clarification?: Question;
  architectureDecision?: ArchitectureReviewDecision & { receipt?: string };
  outcome?: {
    kind?: string;
    reason?: string;
    summary?: string;
    commit?: string;
    evidence?: readonly string[];
  };
};

/** Incrementally group committed frames as the same retained stream grows. */
class TimelineProjection {
  readonly entries: TimelineEntry[] = [];
  private readonly calls = new Map<string, Operation>();
  private readonly questions = new Map<string, TimelineEntry>();
  private readonly answeredQuestions = new Map<string, TimelineEntry>();
  private readonly messages = new Map<string, TimelineEntry>();
  private readonly responses = new Map<
    string,
    { entry: TimelineEntry; timestamp: string | null }
  >();
  private readonly activations = new Map<string, ActivityAttribution>();
  private readonly childMerges = new Map<number, Set<string>>();
  private count = 0;
  private start = 0;
  private retainedDrafts?: { title: string }[];
  private readonly window = new AttemptWindow();

  /** Process every new observation once, retaining its display position. */
  update(frames: readonly TimelineFrame[], execution?: string, expected?: string) {
    for (; this.count < frames.length; this.count++) {
      const frame = frames[this.count]!;
      if (this.window.advance(frame, execution)) {
        this.reset();
        this.start = this.count;
      }
      this.append(frame);
    }
    return this.window.includes(expected)
      ? { entries: this.entries, frames: frames.slice(this.start) }
      : { entries: [], frames: [] };
  }

  /** Reset after a completed attempt and preserve context across an approval pause. */
  private reset() {
    this.entries.length = 0;
    this.calls.clear();
    this.questions.clear();
    this.answeredQuestions.clear();
    this.retainedDrafts = undefined;
    this.messages.clear();
    this.responses.clear();
    this.activations.clear();
    this.childMerges.clear();
  }

  /** Route status messages, questions and check results to their shared timeline. */
  private append(frame: TimelineFrame) {
    const observation = frame.observation as Observation | null;
    if (!observation || questionNotice(observation, this.entries.at(-1)?.question?.question))
      return;
    const { clarification, message, outcome, onboardingSelection, nativeStarted } = observation;
    if (nativeStarted) {
      const actor = observedActor(nativeStarted);
      if (actor) this.activations.set(nativeStarted.activation, actor);
    }
    if (observation.nativeFinished) this.finishResponse(observation.nativeFinished);
    if (observation.architectureDecision)
      this.attachReview(frame, observation.architectureDecision);
    const actor = this.attribution(observation);
    if (clarification?.question) return this.addQuestion(frame, clarification, actor);
    if (onboardingSelection?.drafts?.length) {
      this.retainedDrafts = onboardingSelection.drafts;
      return;
    }
    if (this.addNativeMessage(frame, observation.nativeEvent, actor)) return;
    const mirrored = this.mirroredMerge(frame, outcome);
    if (message || (outcome && !mirrored)) {
      this.add(frame, { actor, message: message ?? outcomeMessage(outcome, this.retainedDrafts) });
      return;
    }
    this.addOperation(frame, observation, actor);
  }

  /** Show a delivery merge once even when its outcome is returned to a parent run. */
  private mirroredMerge({ run, parent }: TimelineFrame, outcome?: Observation['outcome']) {
    if (run === undefined || outcome?.kind !== 'merged' || !outcome.commit) return false;
    const pull = recordedPullReference(outcome.evidence);
    if (!pull) return false;
    const receipt = JSON.stringify([outcome.commit, pull]);
    const mirrored = this.childMerges.get(run)?.has(receipt) ?? false;
    if (parent !== undefined) {
      const receipts = this.childMerges.get(parent) ?? new Set<string>();
      receipts.add(receipt);
      this.childMerges.set(parent, receipts);
    }
    return mirrored;
  }

  /** Attribute observations from the captured activation or the operation's explicit scope. */
  private attribution({ nativeEvent, nativeStarted, operation, scope, actor }: Observation) {
    const activation = nativeEvent?.activation
      ? this.activations.get(nativeEvent.activation)
      : undefined;
    return (
      activation ??
      observedActor(actor) ??
      observedActor(operation) ??
      observedActor(nativeStarted) ??
      observedActor({ component: scope?.owner, activity: scope?.activity })
    );
  }

  /** Update streaming text without moving it out of its original activation and timeline group. */
  private addNativeMessage(
    frame: TimelineFrame,
    nativeEvent: Observation['nativeEvent'],
    actor?: ActivityAttribution,
  ) {
    const item = nativeEvent?.event?.item;
    const text = item?.type === 'agent_message' ? item.text : undefined;
    if (!text) return false;
    const identity = item?.id && JSON.stringify([frame.run, nativeEvent?.activation, item.id]);
    const previous = identity ? this.messages.get(identity) : undefined;
    const entry = previous ?? this.add(frame, { message: text, actor });
    entry.message = text;
    if (identity) this.messages.set(identity, entry);
    const activation = nativeEvent?.activation;
    if (activation && nativeEvent.event?.type === 'item.completed')
      this.responses.set(activation, { entry, timestamp: frame.timestamp });
    return true;
  }

  /** Mirror the harness selection of the last completed message for a successful invocation. */
  private finishResponse({ activation, failure }: NonNullable<Observation['nativeFinished']>) {
    const response = this.responses.get(activation);
    if (response && failure === undefined)
      response.entry.finalResponse = { timestamp: response.timestamp };
    this.responses.delete(activation);
  }

  /** Update a question in place when its journaled decision arrives. */
  private addQuestion(frame: TimelineFrame, clarification: Question, actor?: ActivityAttribution) {
    const id =
      clarification.review?.id ?? JSON.stringify([clarification.scope, clarification.question]);
    const entry = this.questions.get(id) ?? this.add(frame, { question: clarification, actor });
    entry.question = clarification;
    entry.actor ??= actor;
    this.questions.set(id, entry);
    if (clarification.answer !== undefined && clarification.evidence && !clarification.review)
      this.answeredQuestions.set(reviewReceipt(frame, clarification.evidence), entry);
  }

  /** Reopen legacy reviews only when a recorded host decision names the exact answer receipt. */
  private attachReview(
    frame: TimelineFrame,
    { id, baseline, receipt }: NonNullable<Observation['architectureDecision']>,
  ) {
    if (!receipt) return;
    const entry = this.answeredQuestions.get(reviewReceipt(frame, receipt));
    if (entry?.question)
      entry.question = { ...entry.question, review: { kind: 'architecture', id, baseline } };
  }

  /** Keep a tool's final state at the position where it first appeared. */
  private addOperation(
    frame: TimelineFrame,
    observation: Observation,
    actor?: ActivityAttribution,
  ) {
    const { operation, check, nativeEvent } = observation;
    const item = nativeEvent?.event?.item;
    const builtin = item?.type === 'command_execution' || item?.type === 'web_search';
    if (!operation?.name && !check?.id && !builtin) return;
    const call = operation?.call ?? (builtin ? item?.id : undefined);
    const key = call ? JSON.stringify([frame.run, call, nativeEvent?.activation]) : frame.sequence;
    const prior = this.calls.get(key);
    const state = operation?.phase ?? (item?.exit_code ? 'failed' : item?.status);
    if (prior) {
      prior.state = state;
      return;
    }
    const entry = {
      key,
      sequence: frame.sequence,
      label: operation?.name ?? check?.id ?? item!.type!,
      state,
      tool: operation?.name,
      check,
      actor,
    };
    this.calls.set(key, entry);
    (this.entries.at(-1) ?? this.add(frame)).operations.push(entry);
  }

  /** Start one status group at the original observation time. */
  private add(frame: TimelineFrame, value: MessageOrQuestion = {}): TimelineEntry {
    const entry = { key: frame.sequence, timestamp: frame.timestamp, operations: [], ...value };
    this.entries.push(entry);
    return entry;
  }
}

function reviewReceipt(frame: TimelineFrame, path: string) {
  return JSON.stringify([frame.taskID, path]);
}

function observedActor(actor?: ObservedActor): ActivityAttribution | undefined {
  return actor?.component && actor.activity
    ? { component: actor.component, activity: actor.activity }
    : undefined;
}

function questionNotice({ phase, message, outcome }: Observation, question?: string) {
  return (
    (phase === 'question' &&
      (message === objectiveReviewReady ||
        message === architectureReviewLabel ||
        (question !== undefined && message === question))) ||
    (outcome?.kind === 'blocked' &&
      (outcome.reason === objectiveReviewLabel + '.' ||
        outcome.reason === architectureReviewLabel + '.' ||
        (question !== undefined && outcome.reason === question)))
  );
}

function outcomeMessage(outcome: Observation['outcome'], drafts?: { title: string }[]) {
  if (outcome?.kind === 'planned' && drafts) return retainedMessage(drafts);
  return outcome?.summary ?? outcome?.reason ?? outcome?.kind;
}

function retainedMessage(drafts: { title: string }[]) {
  return drafts.length === 1
    ? `Retained objective draft “${drafts[0]!.title}”.`
    : `Retained ${drafts.length} objective drafts.`;
}

const projections = new WeakMap<readonly TimelineFrame[], TimelineProjection>();

export function groupTimeline(
  frames: readonly TimelineFrame[],
  execution?: string,
  expected?: string,
) {
  return projectTimeline(frames, execution, expected).entries;
}

/** Scope the compact projection and the complete ordered audit to the same selected attempt. */
export function projectTimeline(
  frames: readonly TimelineFrame[],
  execution?: string,
  expected?: string,
) {
  let projection = projections.get(frames);
  if (!projection) {
    projection = new TimelineProjection();
    projections.set(frames, projection);
  }
  return projection.update(frames, execution, expected);
}
