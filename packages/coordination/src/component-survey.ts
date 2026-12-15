import { candidateEdited, addChangedPaths, type CandidateEdits } from './execution-resources.js';
import { historySelections } from '../../architecture/src/index.js';
import { z } from 'zod';
import { findingReference } from '../../architecture/src/improvement.js';
import { checkMatches } from '../../foundation/src/index.js';
import type { JournalEvent } from './journal-types.js';
import { RunMeasurements } from './measurements.js';

const name = z.string().trim().min(1);
export const surveySelection = historySelections['survey'];

const count = z.number().int().nonnegative();
const usage = z.strictObject({ reported: count.nullable(), missingTurns: count });
const utilization = z.strictObject({
  input: count,
  cached: count,
  measuredTurns: count,
  missingTurns: count,
  utilization: z.number().nullable(),
});
const cacheUsage = z.strictObject({ firstInference: utilization, overall: utilization });
const transition = z.strictObject({
  conversation: name.nullable(),
  previousModel: name.nullable(),
  model: name,
  turns: count,
  finished: count,
  failures: count,
  durationMs: z.number().nonnegative(),
  cache: cacheUsage,
  output: usage,
});
const evidence = z.strictObject({
  activation: findingReference.optional(),
  noChange: findingReference.optional(),
  repair: findingReference.optional(),
  handoff: findingReference.optional(),
  check: findingReference.optional(),
  failedCheck: findingReference.optional(),
  expectedFailure: findingReference.optional(),
});

export const surveyedComponent = z.strictObject({
  component: name.nullable(),
  activity: name.nullable().optional(),
  activations: count,
  failedActivations: count,
  nativeElapsedMs: z.number().nonnegative().nullable(),
  activationsWithoutUsage: count,
  cache: cacheUsage.optional(),
  transitions: z.array(transition).optional(),
  tokens: z.strictObject({ input: usage, cachedInput: usage, output: usage }),
  completions: count.optional(),
  changedFiles: count.optional(),
  refusals: z
    .array(z.strictObject({ operation: name, count, latest: findingReference }))
    .optional(),
  handoffs: count,
  repairs: count,
  latestRepair: z.strictObject({ reason: z.string(), activity: name.optional() }).optional(),
  noChangeAssessments: count,
  verification: z.strictObject({
    executed: count,
    failed: count,
    expectedFailures: count.optional(),
    unavailable: count,
    reused: count,
    elapsedMs: z.number().nonnegative().nullable(),
  }),
  evidence,
});

export const componentSurvey = z.strictObject({ components: z.array(surveyedComponent) });
type Selection = z.output<typeof surveySelection>;
type Evidence = z.output<typeof evidence>;
type Verification = z.output<typeof surveyedComponent.shape.verification>;

type Actor = { component: string; activity: string };

type RepairOutcome = { kind?: string; reason?: string; activity?: string };

type Observation = CandidateEdits & {
  operation?: Actor & { phase?: string; name: string };
  nativeStarted?: Actor & { activation: string };
  nativeEvent?: { activation: string; event?: { type?: string } };
  nativeFinished?: { activation: string };
  check?: {
    status: number | null | 'not-applicable';
    durationMs?: number;
    diagnostic?: string;
    prerequisite?: string;
    providerFailure?: string;
  };
  scope?: { owner?: string; activity?: string; expected?: 'pass' | 'fail' };
  reusedFrom?: string;
  projectRequest?: { kind?: string };
  architectureAssessment?: unknown;
  activation?: {
    owner?: string;
    step?: string;
    outcome?: RepairOutcome;
  };
  architectureResponseRepair?: unknown;
  reviewerResponseRepair?: unknown;
  reviewerCitationRepair?: unknown;
  researchResponseRepair?: unknown;
  directorResponseRepair?: unknown;
  plannerResponseRepair?: unknown;
  reflectionRepair?: unknown;
};

/** Derive project survey signals from explicit scopes and observed activation identities. */
export function summarizeComponents(events: readonly JournalEvent[], selection: Selection = {}) {
  const survey = new Survey(selection);
  for (const frame of events) survey.accept(frame);
  return { components: survey.view() };
}

/** Resolve event attribution and accumulate signals within a selected project history window. */
class Survey {
  private readonly entries = new Map<string, ComponentMeasurements>();
  private readonly callers = new Map<number, Actor>();
  private readonly active = new Map<string, ComponentMeasurements | undefined>();

  /** Bind the requested actor and journal selection. */
  constructor(private readonly selection: Selection) {}

  /** Return one row per observed component or component and activity. */
  view() {
    return [...this.entries.values()].map((entry) => entry.snapshot());
  }

  /** Pair events with their caller before recording selected signals. */
  accept(frame: JournalEvent) {
    const record = frame.observation as Observation | null;
    if (!record) return;
    const include = this.inRange(frame);
    this.measureActivation(frame, record, include);
    if (include) this.recordSignals(frame, record);
  }

  /** Exclude history beyond the selected cursor or execution from measured totals. */
  private inRange({ sequence, taskID }: JournalEvent) {
    const { after, through, execution } = this.selection;
    const position = BigInt(sequence);
    return (
      (!after || position > BigInt(after)) &&
      (!through || position <= BigInt(through)) &&
      (!execution || taskID === execution)
    );
  }

  /** Correlate activity, usage and completion to the same native invocation. */
  private measureActivation(frame: JournalEvent, record: Observation, include: boolean) {
    const { nativeStarted, nativeFinished, nativeEvent } = record;
    if (nativeStarted) {
      this.callers.set(frame.run, nativeStarted);
      const measurement = include
        ? this.entry(nativeStarted.component, nativeStarted.activity)
        : undefined;
      this.active.set(nativeStarted.activation, measurement);
      measurement?.activation(frame);
    }
    if (
      include &&
      nativeEvent &&
      ['turn.completed', 'thread.model'].includes(nativeEvent.event?.type ?? '')
    )
      this.active.get(nativeEvent.activation)?.activation(frame);
    if (nativeFinished) {
      if (include) this.active.get(nativeFinished.activation)?.activation(frame);
      this.active.delete(nativeFinished.activation);
    }
  }

  /** Use explicit check and repair scope where present and the recorded caller for handoffs. */
  private recordSignals(frame: JournalEvent, record: Observation) {
    const caller = this.callers.get(frame.run);
    const reference = { execution: frame.taskID, sequence: frame.sequence };
    const { operation, activation } = record;
    if (operation?.phase === 'refused' && operation.name)
      this.entry(operation.component, operation.activity)?.refused(operation.name, reference);
    if (activation?.outcome?.kind === 'completed')
      this.entry(activation.owner, activation.step)?.completed();
    if (candidateEdited(record))
      this.entry(record.owner ?? caller?.component, record.activity ?? caller?.activity)?.changed(
        record,
      );
    if (record.check)
      this.entry(record.scope?.owner, record.scope?.activity)?.check(record, reference);
    if (record.projectRequest && record.projectRequest.kind !== 'question')
      this.entry(caller?.component, caller?.activity)?.handoff(reference);
    if (record.architectureAssessment)
      this.entry(caller?.component, caller?.activity)?.noChange(reference);
    if (responseRepair(record)) {
      const actor = record.activation;
      this.entry(actor?.owner ?? caller?.component, actor?.step ?? caller?.activity)?.repair(
        reference,
        actor?.outcome,
      );
    }
  }

  /** Create measurements only for matching actors, keeping unattributed signals visible. */
  private entry(component?: string, activity?: string) {
    if (this.selection.component && this.selection.component !== component) return;
    if (this.selection.activity && this.selection.activity !== activity) return;
    const group = this.selection.groupBy === 'activity' ? (activity ?? null) : undefined;
    const key = JSON.stringify([component, group]);
    const existing = this.entries.get(key);
    if (existing) return existing;
    const entry = new ComponentMeasurements(component ?? null, group);
    this.entries.set(key, entry);
    return entry;
  }
}

function responseRepair(record: Observation) {
  return (
    record.activation?.outcome?.kind === 'repair' ||
    record.architectureResponseRepair ||
    record.reviewerResponseRepair ||
    record.reviewerCitationRepair ||
    record.researchResponseRepair ||
    record.directorResponseRepair ||
    record.plannerResponseRepair ||
    record.reflectionRepair
  );
}

type Reference = z.output<typeof findingReference>;

/** Accumulate one component's attributable effort, outcomes and original evidence pointers. */
class ComponentMeasurements {
  private readonly native = new RunMeasurements();
  private readonly evidence: Evidence = {};
  private readonly noChanges = new Set<string>();
  private readonly verification: Verification = {
    executed: 0,
    failed: 0,
    expectedFailures: 0,
    unavailable: 0,
    reused: 0,
    elapsedMs: null,
  };
  private readonly refusedOperations = new Map<
    string,
    { operation: string; count: number; latest: Reference }
  >();
  private readonly paths = new Set<string>();
  private completions = 0;
  private handoffs = 0;
  private repairs = 0;
  private latestRepair?: z.output<typeof surveyedComponent.shape.latestRepair>;

  /** Name the attributable component, if the observation recorded one. */
  constructor(
    private readonly component: string | null,
    private readonly activity?: string | null,
  ) {}

  /** Count completed activity reports independently of final review. */
  completed() {
    this.completions++;
  }

  /** Count distinct changed paths in the selected window. */
  changed(record: CandidateEdits) {
    addChangedPaths(this.paths, record);
  }

  /** Keep original diagnostics available by reference only. */
  refused(operation: string, latest: Reference) {
    const count = (this.refusedOperations.get(operation)?.count ?? 0) + 1;
    this.refusedOperations.set(operation, { operation, count, latest });
  }

  /** Use canonical provider accounting and cite the latest measured activation. */
  activation(frame: JournalEvent) {
    this.native.accept(frame);
    const record = frame.observation as Observation;
    if (record.nativeStarted)
      this.evidence.activation = { execution: frame.taskID, sequence: frame.sequence };
  }

  /** Separate verification executions, reuse and unavailable checks. */
  check({ check, scope, reusedFrom }: Observation, reference: Reference) {
    if (!check || check.status === 'not-applicable') return;
    const group = this.verification;
    this.evidence.check = reference;
    if (reusedFrom) {
      group.reused++;
      return;
    }
    if (check.status === null || check.diagnostic || check.prerequisite || check.providerFailure) {
      group.unavailable++;
      return;
    }
    group.executed++;
    if (check.durationMs !== undefined) group.elapsedMs = (group.elapsedMs ?? 0) + check.durationMs;
    if (!checkMatches(check, scope?.expected)) {
      group.failed++;
      this.evidence.failedCheck = reference;
    } else if (scope?.expected === 'fail') {
      group.expectedFailures = (group.expectedFailures ?? 0) + 1;
      this.evidence.expectedFailure = reference;
    }
  }

  /** Count a no-change assessment once per execution. */
  noChange(reference: Reference) {
    this.noChanges.add(reference.execution);
    this.evidence.noChange = reference;
  }

  /** Retain the handoff count and its latest original observation. */
  handoff(reference: Reference) {
    this.handoffs++;
    this.evidence.handoff = reference;
  }

  /** Record a repair without attributing it to the recipient of the later response. */
  repair(reference: Reference, outcome?: RepairOutcome) {
    this.repairs++;
    this.evidence.repair = reference;
    this.latestRepair = outcome?.reason
      ? { reason: outcome.reason, activity: outcome.activity }
      : undefined;
  }

  /** Report measured totals with explicit missing usage. */
  snapshot(): z.output<typeof surveyedComponent> {
    const { usage, profiles, cache, transitions } = this.native.snapshot();
    const sum = (key: ProfileCounter) =>
      profiles.reduce((total, profile) => total + profile[key], 0);
    return {
      component: this.component,
      ...(this.activity !== undefined && { activity: this.activity }),
      activations: sum('activations'),
      failedActivations: sum('failedActivations'),
      nativeElapsedMs: sum('finishedActivations') ? sum('durationMs') : null,
      activationsWithoutUsage: sum('activationsWithoutUsage'),
      cache,
      transitions,
      tokens: {
        input: usage.input_tokens,
        cachedInput: usage.cached_input_tokens,
        output: usage.output_tokens,
      },
      changedFiles: this.paths.size,
      completions: this.completions,
      refusals: [...this.refusedOperations.values()],
      handoffs: this.handoffs,
      repairs: this.repairs,
      ...(this.latestRepair && { latestRepair: this.latestRepair }),
      noChangeAssessments: this.noChanges.size,
      verification: this.verification,
      evidence: this.evidence,
    };
  }
}

type ProfileCounter =
  | 'activations'
  | 'failedActivations'
  | 'finishedActivations'
  | 'durationMs'
  | 'activationsWithoutUsage';
