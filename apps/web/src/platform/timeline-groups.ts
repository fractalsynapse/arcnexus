import {
  objectiveReviewLabel,
  objectiveReviewReady,
} from '../../../../packages/planner/src/objective-review.js';
import { architectureReviewLabel } from '../../../../packages/architecture/src/review.js';
import type { ArchitectureReviewDecision } from '../../../../packages/architecture/src/review.js';
import type { WorkflowReview } from '../../../../packages/coordination/src/workflow-review.js';
import type { CheckResult, CheckScope } from '../../../../packages/execution/src/index.js';
import type { TimelineFrame } from './timeline-stream.js';
import { AttemptWindow } from '../../../../packages/coordination/src/attempt-window.js';
import {
  ExecutionResponses,
  nativeMessageKey,
  recordedPullReference,
} from '../../../../packages/coordination/src/execution-resources.js';

interface RecordedVerification {
  activityVerification?: CheckScope['activityVerification'];
  check?: CheckResult;
  checkOrigin?: 'tool';
  scope?: CheckScope;
  reusedFrom?: string;
}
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
  verification?: true;
  actor?: ActivityAttribution;
  operations: Operation[];
};

export interface ActivityAttribution {
  component: string;
  activity: string;
}

type ObservedActor = Partial<ActivityAttribution>;
type DisplayEntry = Pick<TimelineEntry, 'message' | 'question' | 'actor' | 'verification'>;

export interface Operation {
  milestone?: string;
  key: string;
  sequence: string;
  label: string;
  state?: string;
  tool?: string;
  check?: CheckResult;
  reusedFrom?: string;
  actor?: ActivityAttribution;
}

type Observation = RecordedVerification & {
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
        delta?: string;
        status?: string;
        exit_code?: number;
      };
    };
  };
  operation?: ObservedActor & { name?: string; call?: string; phase?: string };
  actor?: ObservedActor;
  stagingCheck?: { observation?: RecordedVerification };
  productionCheck?: { observation?: RecordedVerification };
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
  private readonly visibleChecks = new Map<string, string>();
  private readonly questions = new Map<string, TimelineEntry>();
  private readonly answeredQuestions = new Map<string, TimelineEntry>();
  private readonly messages = new Map<string, TimelineEntry>();
  private responses = new ExecutionResponses();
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
    this.visibleChecks.clear();
    this.questions.clear();
    this.answeredQuestions.clear();
    this.retainedDrafts = undefined;
    this.messages.clear();
    this.responses = new ExecutionResponses();
    this.childMerges.clear();
  }

  /** Route status messages, questions and check results to their shared timeline. */
  private append(frame: TimelineFrame) {
    const observation = frame.observation as Observation | null;
    if (!observation || questionNotice(observation, this.entries.at(-1)?.question?.question))
      return;
    const { clarification, message, outcome, onboardingSelection } = observation;
    const result = this.responses.accept(frame);
    const finalEntry = result && this.messages.get(result.key);
    if (finalEntry) {
      finalEntry.message = result.message;
      finalEntry.finalResponse = { timestamp: result.timestamp };
    }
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
    const verification = recordedCheck(observation);
    if (verification.check?.id && verification.checkOrigin !== 'tool')
      this.addVerification(frame, verification);
    else this.addOperation(frame, observation, actor);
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
      ? this.responses.actor(nativeEvent.activation)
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
    if (item?.type !== 'agent_message' || (!item.text && !item.delta)) return false;
    const key = nativeMessageKey(frame, nativeEvent?.activation, item.id);
    const existing = this.messages.get(key);
    const text = item.text ?? (existing?.message ?? '') + (item.delta ?? '');
    const entry = existing ?? this.add(frame, { message: text, actor });
    if (!entry.finalResponse) entry.message = text;
    this.messages.set(key, entry);
    return true;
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
    const { operation, nativeEvent } = observation;
    const item = nativeEvent?.event?.item;
    const builtin = item?.type === 'command_execution' || item?.type === 'web_search';
    if (!operation?.name && !builtin) return;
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
      label: operation?.name ?? item!.type!,
      state,
      tool: operation?.name,
      actor,
    };
    this.calls.set(key, entry);
    const latest = this.entries.at(-1);
    (latest && !latest.verification ? latest : this.add(frame)).operations.push(entry);
  }

  /** Keep verification results at their journal position for Audit and separate from tool calls. */
  private addVerification(
    frame: TimelineFrame,
    { check, scope, reusedFrom, activityVerification }: RecordedVerification,
  ) {
    if (!check) return;
    const identity = checkReceipt(frame, check, scope, activityVerification?.milestone);
    const result = JSON.stringify([check.log, check.status]);
    if (check.log && reusedFrom === check.log && this.visibleChecks.get(identity) === result)
      return;
    this.visibleChecks.set(identity, result);
    const actor = observedActor({ component: scope?.owner, activity: scope?.activity });
    this.add(frame, { actor, verification: true }).operations.push({
      key: frame.sequence,
      sequence: frame.sequence,
      label: check.id,
      milestone: activityVerification?.milestone,
      actor,
      check,
      reusedFrom,
    });
  }

  /** Start one status group at the original observation time. */
  private add(frame: TimelineFrame, value: DisplayEntry = {}): TimelineEntry {
    const entry = { key: frame.sequence, timestamp: frame.timestamp, operations: [], ...value };
    this.entries.push(entry);
    return entry;
  }
}

/** Keep original results visible and omit only repeat references to the same evidence. */
function checkReceipt(
  { run }: TimelineFrame,
  check: CheckResult,
  scope?: CheckScope,
  milestone?: string,
) {
  return JSON.stringify([run, check.id, scope?.owner, scope?.activity, scope?.expected, milestone]);
}

function recordedCheck(observation: Observation): RecordedVerification {
  const { stagingCheck, productionCheck } = observation;
  return stagingCheck?.observation ?? productionCheck?.observation ?? observation;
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
