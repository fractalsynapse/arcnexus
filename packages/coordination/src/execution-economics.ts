import { checkMatches } from '../../foundation/src/index.js';
import type { JournalEvent } from './journal-types.js';
import { addChangedPaths, type CandidateEdits } from './execution-resources.js';
import { RunMeasurements, totalUsage } from './measurements.js';

type Assignment = { owner: string; activity: string; milestone: string; contribution?: string };
type Point = Pick<JournalEvent, 'sequence' | 'timestamp'>;
type Segment = Assignment & {
  checks: Check[];
  reused: number;
  usage?: ReturnType<typeof totalUsage>;
  previous?: Point;
  start: Point;
  end?: Point;
  elapsedMs?: number | null;
};
type Supplier = {
  request: Point;
  caller?: string;
  milestone?: string;
  returned?: Point;
  elapsedMs?: number | null;
};
type Landing = { scope: 'staging' | 'production'; commit: string; authority: string };
type LandedCheck = Omit<Landing, 'scope'> & { observation: Event };
type Check = Point &
  Partial<Landing> & {
    id: string;
    durationMs?: number;
    status: number | null | 'not-applicable';
    comparableTo?: Point;
  };
type Event = CandidateEdits & {
  editReceipt?: { before?: string; after?: string };
  activation?: { outcome?: { kind?: string } };
  verdict?: { kind: string };
  candidateCheckFailure?: unknown;
  stagingCorrection?: unknown;
  phase?: string;
  message?: string;
  assignmentActivity?: Assignment;
  projectRequest?: { kind: string; milestone?: string };

  scope?: { expected?: 'pass' | 'fail'; owner?: string; activity?: string };
  stagingCheck?: LandedCheck;
  productionCheck?: LandedCheck;
  check?: Check & {
    source?: string;
    images?: Record<string, string>;
    args?: string[];
    command?: string;
    diagnostic?: string;
    prerequisite?: string;
  };
  reusedFrom?: string;
  checkInput?: string;
  outcome?: { kind: string; reason?: string; commit?: string };
};

/** Historical progress predates structured attribution. Never infer ownership from tool output. */
function assignment(event: Event): Assignment | undefined {
  if (event.assignmentActivity) return event.assignmentActivity;
  if (event.phase !== 'activity') return;
  const parts = /^([^/ ]+)\/([^ ]+) \((.+)\)$/.exec(event.message ?? '');
  if (parts) return { owner: parts[1]!, activity: parts[2]!, milestone: parts[3]! };
}

/** Wall intervals are inclusive of nested checks. Missing timestamps remain unknown. */
function elapsed(a: Point | undefined, b: Point | undefined) {
  if (!a?.timestamp || !b?.timestamp) return null;
  const duration = Date.parse(b.timestamp) - Date.parse(a.timestamp);
  return duration >= 0 ? duration : null;
}

/** Project one observed serial execution path. Similar checks never authorize evidence reuse. */
export function executionEconomics(events: readonly JournalEvent[], execution: string) {
  const path = new ExecutionPath();
  const totals = new RunMeasurements();
  for (const frame of events) {
    totals.accept(frame.taskID === execution ? { ...frame, parent: undefined } : frame);
    if (frame.taskID === execution && frame.observation) path.accept(frame);
  }
  const end = events.at(-1);
  const measurements = totals.snapshot(end?.timestamp ? Date.parse(end.timestamp) : 0);
  const view = path.view(events[0], end);
  return {
    execution,
    through: end?.sequence,
    measurements,
    costPerDeliveryUsd: view.delivery.merged ? measurements.cost.estimate : null,
    ...view,
    analysis: analysis(view, end),
  };
}

/** Attribute serial intervals separately from the inclusive checks they contain. */
class ExecutionPath {
  private readonly segments: Segment[] = [];
  private readonly suppliers: Supplier[] = [];
  private readonly checks: Check[] = [];
  private readonly phases: { phase: string; start: Point }[] = [];
  private readonly matches = new Map<string, Point>();
  private readonly files = new Set<string>();
  private readonly delivery = new DeliveryEvidence();
  private readonly latest = new Map<string, Point>();
  private current?: Segment;
  private meter?: RunMeasurements;
  private firstEdit?: Point;
  private lastEdit?: Point;
  private firstExpectedFailure?: Point;
  private outcome?: Event['outcome'];
  private reused = 0;

  /** Observe only root events after project-scoped timeline selection. */
  accept(frame: JournalEvent) {
    const event = frame.observation as Event;
    const point = { sequence: frame.sequence, timestamp: frame.timestamp };
    this.delivery.observe(event, point);
    const next = assignment(event);
    if (event.phase && this.phases.at(-1)?.phase !== event.phase)
      this.phases.push({ phase: event.phase, start: point });
    if (this.current && (next || event.outcome || (event.phase && event.phase !== 'activity'))) {
      this.current.end = point;
      this.current.elapsedMs = elapsed(this.current.start, point);
      this.current = undefined;
    }
    if (next) this.begin(next, point);
    if (this.current) this.meter?.accept(frame);
    this.record(event, point);
  }

  /** Track causal events against the activity active after any transition. */
  private record(event: Event, point: Point) {
    if (event.projectRequest?.kind === 'supplier')
      this.suppliers.push({
        request: point,
        caller: this.current?.milestone,
        milestone: event.projectRequest.milestone,
      });
    const paths = new Set<string>();
    if (
      event.editReceipt?.before === undefined ||
      event.editReceipt.before !== event.editReceipt.after
    )
      addChangedPaths(paths, event);
    if (paths.size) {
      this.firstEdit ??= point;
      this.lastEdit = point;
      for (const path of paths) this.files.add(path);
    }
    if (event.outcome) this.outcome = { kind: event.outcome.kind, reason: event.outcome.reason };
    if (event.check) this.check(event, point);
    else {
      const landed = event.stagingCheck ?? event.productionCheck;
      if (landed?.observation?.check)
        this.check(landed.observation, point, {
          scope: event.stagingCheck ? 'staging' : 'production',
          commit: landed.commit,
          authority: landed.authority,
        });
    }
  }

  /** Close supplier waits at the first return to their actual caller. */
  private begin(next: Assignment, point: Point) {
    const key = JSON.stringify([next.owner, next.milestone, next.activity]);
    const prior = this.latest.get(key);
    this.latest.set(key, point);
    this.current = {
      ...next,
      checks: [],
      reused: 0,
      start: point,
      ...(prior && { previous: prior }),
    };
    const segment = this.current;
    this.meter = new RunMeasurements((_, usage) => {
      segment.usage = usage;
    });
    this.segments.push(segment);
    for (const wait of this.suppliers)
      if (!wait.returned && wait.caller === next.milestone) {
        wait.returned = point;
        wait.elapsedMs = elapsed(wait.request, point);
      }
  }

  /** Track real invocations independently of explicit reuse. */
  private check(event: Event, point: Point, landing?: Landing) {
    const segment = landing ? undefined : this.current;
    const check = event.check!;
    if (event.reusedFrom) {
      this.reused++;
      if (segment) segment.reused++;
      return;
    }
    if (!landing && event.scope?.expected === 'fail' && checkMatches(check, 'fail'))
      this.firstExpectedFailure ??= point;
    const { id, source, images, command, args, durationMs, status } = check;
    const input =
      event.checkInput ??
      (source && images
        ? JSON.stringify([id, source, command, args, images, event.scope])
        : undefined);
    const key = input && JSON.stringify([landing, input]);
    this.checks.push({
      ...point,
      ...landing,
      id,
      durationMs,
      status,
      comparableTo: key ? this.matches.get(key) : undefined,
    });
    segment?.checks.push(this.checks.at(-1)!);
    if (key) this.matches.set(key, point);
  }

  /** Preserve actual references and avoid adding check time to elapsed time. */
  view(start?: Point, end?: Point) {
    const { outcome, files, firstEdit, firstExpectedFailure, segments, suppliers, checks, reused } =
      this;
    return {
      outcome,
      delivery: this.delivery.summary(start),
      files: [...files],
      firstEdit,
      lastEdit: this.lastEdit,
      firstExpectedFailure,
      timeToFirstEditMs: elapsed(start, firstEdit),
      timeToExpectedFailureMs: elapsed(start, firstExpectedFailure),
      segments,
      suppliers,
      checks,
      reused,
      phases: this.phases.map((item, index) => ({
        ...item,
        elapsedMs: elapsed(item.start, this.phases[index + 1]?.start ?? end),
      })),
    };
  }
}

/** Separate independent review from actual publication and later staging rework. */
class DeliveryEvidence {
  private firstPass: boolean | null = null;
  private firstAcceptance?: Point;
  private merged?: Point & { commit: string };
  private repairs = 0;
  private escalations = 0;
  private rejections = 0;
  private checkFailures = 0;
  private stagingCorrections = 0;

  /** Count rework and retain the first assembled verdict and publication evidence. */
  observe(event: Event, point: Point) {
    const action = event.activation?.outcome?.kind;
    if (action === 'repair') this.repairs++;
    if (action === 'escalation') this.escalations++;
    if (event.stagingCorrection) this.stagingCorrections++;
    if (event.candidateCheckFailure) this.checkFailures++;
    if (event.verdict?.kind === 'rejected') this.rejections++;
    if (event.verdict || event.candidateCheckFailure)
      this.firstPass ??= event.verdict?.kind === 'accepted';
    if (event.verdict?.kind === 'accepted') this.firstAcceptance ??= point;
    if (event.outcome?.kind === 'merged' && event.outcome.commit)
      this.merged = { ...point, commit: event.outcome.commit };
  }

  /** Derive separate review and landing times from the receipt start. */
  summary(start?: Point) {
    return {
      firstPass: this.firstPass,
      firstAcceptance: this.firstAcceptance,
      merged: this.merged,
      repairs: this.repairs,
      escalations: this.escalations,
      rejections: this.rejections,
      checkFailures: this.checkFailures,
      stagingCorrections: this.stagingCorrections,
      timeToAcceptanceMs: elapsed(start, this.firstAcceptance),
      timeToMergeMs: elapsed(start, this.merged),
    };
  }
}

type PathView = ReturnType<ExecutionPath['view']>;

function sumKnown(values: (number | undefined | null)[]) {
  return values.reduce<number | null>(
    (total, value) => (total === null || value == null ? null : total + value),
    0,
  );
}

/** Contributions can interleave. Sum disjoint active intervals, excluding supplier gaps. */
function contributions(segments: Segment[]) {
  const groups = new Map<string, Segment[]>();
  for (const s of segments) {
    const key = JSON.stringify([s.owner, s.milestone, s.contribution]);
    const group = groups.get(key) ?? [];
    group.push(s);
    groups.set(key, group);
  }
  return Array.from(groups.values(), (group) => {
    const { owner, milestone, contribution, start } = group[0]!;
    return {
      owner,
      milestone,
      contribution,
      start,
      usage: totalUsage(group.flatMap((s) => (s.usage ? [s.usage] : []))),
      activeMs: sumKnown(group.map((s) => s.elapsedMs)),
      verification: verification(
        group.flatMap((s) => s.checks),
        group.reduce((n, s) => n + s.reused, 0),
      ),
      returns: group.filter((s) => s.previous).length,
      activities: group.map((s) => s.activity),
    };
  });
}

function verification(checks: Check[], reused: number) {
  const repeated = checks.filter((check) => check.comparableTo);
  return {
    executions: checks.length,
    reused,
    workMs: sumKnown(checks.map((c) => c.durationMs)),
    repeatedMs: sumKnown(repeated.map((c) => c.durationMs)),
    repeated,
  };
}

/** Serial activity spans form the observed critical path. Phase, check and wait views overlap it. */
function analysis(view: PathView, end?: Point) {
  const { segments, checks, reused, delivery, lastEdit, suppliers, phases } = view;
  const path = segments.map((s) => ({ ...s, elapsedMs: s.elapsedMs ?? elapsed(s.start, end) }));
  return {
    lastEdit,
    afterEditToAcceptanceMs: elapsed(lastEdit, delivery.firstAcceptance),
    afterEditToMergeMs: elapsed(lastEdit, delivery.merged),
    criticalPath: path.map(({ checks, reused, ...s }) => ({
      ...s,
      verification: verification(checks, reused),
    })),
    contributions: contributions(path),
    verification: verification(checks, reused),
    phases,
    suppliers,
    activeMs: sumKnown(path.map((s) => s.elapsedMs)),
  };
}

/** Keep comparable outcomes and references while omitting full check and model inventories. */
export function economicSummary(value: ReturnType<typeof executionEconomics>) {
  const {
    execution,
    through,
    measurements,
    analysis,
    outcome,
    delivery,
    timeToFirstEditMs,
    timeToExpectedFailureMs,
  } = value;
  const { wallElapsedMs, processingElapsedMs, usage, cost } = measurements;
  return {
    execution,
    through,
    outcome,
    delivery,
    timeToFirstEditMs,
    timeToExpectedFailureMs,
    analysis,
    wallElapsedMs,
    processingElapsedMs,
    usage,
    cost,
    filesChanged: value.files.length,
  };
}
