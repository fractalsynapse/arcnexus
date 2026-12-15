import { checkMatches } from '../../foundation/src/index.js';
import type { JournalEvent } from './journal-types.js';
import { RunMeasurements } from './measurements.js';

type Assignment = { owner: string; activity: string; milestone: string; contribution?: string };
type Point = Pick<JournalEvent, 'sequence' | 'timestamp'>;
type Segment = Assignment & {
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
type Check = Point & {
  id: string;
  durationMs?: number;
  status: number | null | 'not-applicable';
  comparableTo?: Point;
};
type Event = {
  activation?: { outcome?: { kind?: string } };
  verdict?: { kind: string };
  candidateCheckFailure?: unknown;
  stagingCorrection?: unknown;
  phase?: string;
  message?: string;
  assignmentActivity?: Assignment;
  projectRequest?: { kind: string; milestone?: string };
  editReceipt?: { before: string; after: string; path: string };
  scope?: { expected?: 'pass' | 'fail'; owner?: string; activity?: string };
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
  return a?.timestamp && b?.timestamp ? Date.parse(b.timestamp) - Date.parse(a.timestamp) : null;
}

/** Project one observed serial execution path. Similar checks never authorize evidence reuse. */
export function executionEconomics(events: readonly JournalEvent[], execution: string) {
  const path = new ExecutionPath();
  const totals = new RunMeasurements();
  for (const frame of events) {
    const { sequence, timestamp } = frame;
    totals.accept(frame.taskID === execution ? { ...frame, parent: undefined } : frame);
    if (frame.taskID === execution && frame.observation)
      path.accept(frame.observation as Event, { sequence, timestamp });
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
  private current?: Segment;
  private firstEdit?: Point;
  private firstExpectedFailure?: Point;
  private outcome?: Event['outcome'];
  private reused = 0;

  /** Observe only root events after project-scoped timeline selection. */
  accept(event: Event, point: Point) {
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
    if (event.projectRequest?.kind === 'supplier')
      this.suppliers.push({
        request: point,
        caller: this.current?.milestone,
        milestone: event.projectRequest.milestone,
      });
    if (event.editReceipt && event.editReceipt.before !== event.editReceipt.after) {
      this.firstEdit ??= point;
      this.files.add(event.editReceipt.path);
    }
    if (event.outcome) this.outcome = { kind: event.outcome.kind, reason: event.outcome.reason };
    if (event.check) this.check(event, point);
  }

  /** Close supplier waits at the first return to their actual caller. */
  private begin(next: Assignment, point: Point) {
    const prior = this.segments.findLast(
      (s) =>
        s.owner === next.owner && s.milestone === next.milestone && s.activity === next.activity,
    );
    this.current = { ...next, start: point, ...(prior && { previous: prior.start }) };
    this.segments.push(this.current);
    for (const wait of this.suppliers)
      if (!wait.returned && wait.caller === next.milestone) {
        wait.returned = point;
        wait.elapsedMs = elapsed(wait.request, point);
      }
  }

  /** Track real invocations independently of explicit reuse. */
  private check(event: Event, point: Point) {
    const check = event.check!;
    if (event.reusedFrom) {
      this.reused++;
      return;
    }
    if (event.scope?.expected === 'fail' && checkMatches(check, 'fail'))
      this.firstExpectedFailure ??= point;
    const { id, source, images, command, args, durationMs, status } = check;
    const key =
      event.checkInput ??
      (source && images
        ? JSON.stringify([id, source, command, args, images, event.scope])
        : undefined);
    this.checks.push({
      ...point,
      id,
      durationMs,
      status,
      comparableTo: key ? this.matches.get(key) : undefined,
    });
    if (key) this.matches.set(key, point);
  }

  /** Preserve actual references and avoid adding check time to elapsed time. */
  view(start?: Point, end?: Point) {
    const {
      outcome,
      files,
      firstEdit,
      firstExpectedFailure,
      segments,
      suppliers,
      checks,
      reused,
      phases,
    } = this;
    return {
      outcome,
      delivery: this.delivery.summary(start),
      files: [...files],
      firstEdit,
      firstExpectedFailure,
      timeToFirstEditMs: elapsed(start, firstEdit),
      timeToExpectedFailureMs: elapsed(start, firstExpectedFailure),
      segments,
      suppliers,
      checks,
      reused,
      phases: phases.map((item, index) => ({
        ...item,
        elapsedMs: elapsed(item.start, phases[index + 1]?.start ?? end),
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
