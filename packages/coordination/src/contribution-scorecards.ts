import { DeadlineLedger } from './deadline-ledger.js';
import { supplierEpisodes } from './supplier-episodes.js';
import type { JournalEvent } from './journal-types.js';
import { RunMeasurements } from './measurements.js';

interface Node {
  behavior?: { before: string; action: string; after: string; effects: { writer: string }[] };
  id: string;
  owner: string;
  criteria?: { id: string }[];
  dependsOn?: string[];
}
interface Timing {
  phase: string;
  node?: string;
  at: number;
  startedAt?: number;
  queuedMs?: number;
  target?: number;
  deadline?: number;
  final?: boolean;
}
interface Change {
  path: string;
  before?: string | null;
  after?: string | null;
}
interface Diff {
  path: string;
  added?: number;
  deleted?: number;
}
interface Observation {
  outcome?: { kind: string };
  diff?: Diff[];
  contributionNode?: string;
  plan?: { milestones?: Node[] };
  milestoneTiming?: Timing;
  milestoneClosed?: { id: string; checkpoint?: string };
  graph?: {
    original?: string[];
    version: number;
    cause?: { kind: string };
    affected?: string[];
    added?: string[];
  };
  hostTiming?: { phase: string; start: string; elapsedMs: number };
  nativeStarted?: { milestone?: string; activation: string };
  nativeEvent?: { activation: string; event?: { type?: string } };
  nativeFinished?: { activation: string };
  milestoneThread?: { milestone: string; threadId: string };
  operation?: { durationMs?: number; phase?: string; refusal?: unknown };
  edits?: Change[];
  architectureWrite?: Change & { id: string };
  approvedBatch?: string;
  checkpoint?: { head: string };
  command?: { command: string; status: number | null; durationMs: number };
  buildReuse?: unknown;
  buildProduced?: unknown;
  reusedFrom?: string;
  repair?: { milestone?: string };
  feedback?: { kind: string; requester?: string };
  reflection?: { delegations?: unknown[] };
  clarification?: { answer?: string };
  milestoneIntegrated?: {
    diff?: Diff[];
    node: string;
    source: string;
    head: string;
    parent: string;
  };
}
interface Window {
  start: number;
  end: number;
}

/** Union intersecting spans. A nested tool call and its parent consume one interval of wall time. */
function union(windows: Window[]) {
  let length = 0,
    through = -Infinity;
  for (const { start, end } of windows.sort((a, b) => a.start - b.start)) {
    length += Math.max(0, end - Math.max(through, start));
    through = Math.max(through, end);
  }
  return length;
}

function measured(frames: JournalEvent[], now: number) {
  const measurement = new RunMeasurements();
  for (const frame of frames) measurement.accept(frame);
  const { usage, cost, nativeElapsedMs, profiles } = measurement.snapshot(now);
  return { usage, cost, nativeElapsedMs, profiles };
}

function breakdown(frame: JournalEvent, record: Observation) {
  const host = record.hostTiming;
  if (host && host.phase !== 'milestone')
    return { phase: host.phase, start: Date.parse(host.start), duration: host.elapsedMs };
  const duration = record.operation?.durationMs;
  if (duration !== undefined && frame.timestamp)
    return { phase: 'tool', start: Date.parse(frame.timestamp) - duration, duration };
}

function phases(events: JournalEvent[], window: Window | undefined) {
  const totals = new Map<string, number>();
  const intervals: Window[] = [];
  for (const frame of events) {
    const interval = breakdown(frame, frame.observation as Observation);
    if (!interval || !window) continue;
    const { phase, start, duration } = interval;
    const begin = Math.max(window.start, start),
      end = Math.min(window.end, start + duration);
    if (!(begin < end)) continue;
    intervals.push({ start: begin, end });
    totals.set(phase, (totals.get(phase) ?? 0) + end - begin);
  }
  const observedMs = union(intervals);
  return {
    phaseMs: Object.fromEntries(totals),
    observedMs,
    overlapMs: [...totals.values()].reduce((n, v) => n + v, 0) - observedMs,
    unattributedMs: window ? window.end - window.start - observedMs : null,
  };
}

/** Count each net change once. Protected write intents need a committed batch. */
function modifiedPaths(rows: Observation[]) {
  const applied = new Set(
    rows.flatMap((r) => (r.approvedBatch && r.checkpoint?.head ? [r.approvedBatch] : [])),
  );
  const changes = new Map<string, Change>();
  for (const { edits, architectureWrite: write } of rows) {
    const files = write && applied.has(write.id) ? [write] : (edits ?? []);
    for (const change of files) {
      const original = changes.get(change.path);
      changes.set(change.path, original ? { ...original, after: change.after } : change);
    }
  }
  return [...changes.values()]
    .filter(({ before, after }) => before === undefined || after === undefined || before !== after)
    .map(({ path }) => path);
}

/** Unknown or binary changes cannot be credited as zero lines. Count only this owner's paths. */
function efficiency(rows: Observation[], files: string[], elapsed: number | null) {
  const changes = new Map<string, Diff>();
  for (const row of rows) {
    const diff =
      row.milestoneIntegrated?.diff ??
      (row.approvedBatch && row.checkpoint?.head ? row.diff : undefined);
    for (const edit of diff ?? [])
      changes.set(edit.path, changes.has(edit.path) ? { path: edit.path } : edit);
  }
  const sum = (key: 'added' | 'deleted') =>
    files.reduce<number | null>((total, path) => {
      const lines = changes.get(path)?.[key];
      return total === null || lines === undefined ? null : total + lines;
    }, 0);
  const added = sum('added'),
    deleted = sum('deleted');
  const lines = added === null || deleted === null ? null : added + deleted;
  const rate = (size: number | null) =>
    elapsed && size !== null ? (size * 60000) / elapsed : null;
  const milestoneEfficiency = rate(files.length);
  return {
    milestoneEfficiency,
    aboveEfficiencyTarget: milestoneEfficiency === null ? null : milestoneEfficiency > 0.5,
    linesAdded: added,
    linesDeleted: deleted,
    linesChanged: lines,
    linesPerFile: files.length && lines !== null ? lines / files.length : null,
    linesPerMinute: rate(lines),
  };
}

/** Track only stable milestone identities. Never infer a writer from event adjacency. */
class Contribution {
  readonly frames: JournalEvent[] = [];
  readonly clocks: Timing[] = [];
  closure?: Observation['milestoneClosed'];
  private ended?: number;
  private priorMs: number | null = 0;

  /** A rewind revokes completion but keeps the first clock and all prior effort. */
  record(clock: Timing, heldAt?: number) {
    if (clock.phase === 'trial') {
      const prior = heldAt !== undefined && heldAt <= clock.at && this.window(heldAt);
      this.priorMs =
        prior && this.priorMs !== null ? this.priorMs + (prior.end - prior.start) : null;
    }
    this.clocks.push(clock);
    if (clock.phase === 'reopened') {
      this.ended = undefined;
      this.closure = undefined;
    }
    if (
      (clock.phase === 'accepted' && !clock.final) ||
      clock.phase === 'delivered' ||
      clock.phase === 'expired'
    )
      this.ended = clock.at;
  }

  /** Charge final review and delivery through the last authoritative timestamp. */
  window(now: number) {
    const start = this.clocks.findLast(
      (c) => c.phase === 'dispatched' || c.phase === 'trial',
    )?.startedAt;
    const end = this.ended ?? now;
    if (start !== undefined && end >= start) return { start, end };
  }

  /** Preserve original observations by sequence, including corrections and failed attempts. */
  report(node: Node, now: number, ledger: DeadlineLedger) {
    const window = this.window(now);
    const dispatch = this.clocks.findLast((c) => c.phase === 'dispatched' || c.phase === 'trial');
    const rows = this.frames.map((f) => f.observation as Observation);
    const elapsedMs = window ? window.end - window.start : null;
    // Committed files and token totals include every attempt. Match their denominator.
    const processingMs =
      this.priorMs !== null && elapsedMs !== null ? this.priorMs + elapsedMs : null;
    const files = modifiedPaths(rows);
    return {
      owner: node.owner,
      criteria: node.criteria?.map((c) => c.id),
      checkpoint: this.closure?.checkpoint,
      queuedMs: this.clocks.find((c) => c.phase === 'dispatched')?.queuedMs ?? null,
      attempts: this.clocks.filter((c) => c.phase === 'dispatched' || c.phase === 'trial'),
      elapsedMs,
      processingMs,
      files,
      filesModified: files.length,
      ...efficiency(rows, files, processingMs),
      startedAt: window?.start,
      endedAt: window?.end,
      target: dispatch?.target,
      deadline: dispatch?.deadline,
      wallClock: window ? ledger.window(window.start, window.end) : null,
      ...phases(this.frames, window),
      ...measured(this.frames, now),
      ...this.evidence(rows),
    };
  }

  /** Attribute each proof and correction to its own durable sequence. */
  private evidence(rows: Observation[]) {
    return {
      reusedChecks: rows.filter((r) => r.reusedFrom).length,
      toolCalls: rows.filter((r) => r.operation?.phase === 'completed').length,
      refusals: rows.filter((r) => r.operation?.phase === 'completed' && r.operation.refusal)
        .length,
      threads: [...new Set(rows.flatMap((r) => r.milestoneThread?.threadId ?? []))],
      activations: rows.filter((r) => r.nativeStarted).length,
      checks: rows.flatMap((r, i) =>
        r.command ? [{ ...commandFacts(r.command), sequence: this.frames[i]!.sequence }] : [],
      ),
      builds: rows.filter((r) => r.buildProduced).length,
      buildReuses: rows.filter((r) => r.buildReuse).length,
      repairs: rows.filter((r) => r.repair).length,
      supplierRequests: supplierEpisodes(this.frames).size,
      supplierObservations: rows.filter((r) => r.feedback?.kind === 'supplier').length,
      delegations: rows.flatMap((r) => r.reflection?.delegations ?? []),
      integrations: rows.flatMap((r) => r.milestoneIntegrated ?? []),
      answeredQuestions: rows.filter((r) => r.clarification?.answer !== undefined).length,
    };
  }
}
function commandFacts({ command, status, durationMs }: NonNullable<Observation['command']>) {
  return { command, status, durationMs };
}

/** Do not add supplier wait twice when the originating node and prerequisite overlap. */
function criticalPath(nodes: Node[], work: Map<string, Contribution>, now: number) {
  const paths = new Map<string, { nodes: string[]; spans: Window[]; elapsedMs: number }>();
  let longest: ReturnType<typeof paths.get>;
  for (const node of nodes) {
    const window = work.get(node.id)?.window(now);
    if (!window) return null;
    const parents = node.dependsOn ?? [];
    for (const predecessor of parents.length ? parents : [undefined]) {
      const prior = predecessor ? paths.get(predecessor) : undefined;
      if (predecessor && !prior) return null;
      const spans = [...(prior?.spans ?? []), window];
      const elapsedMs = union(spans);
      if ((paths.get(node.id)?.elapsedMs ?? -1) >= elapsedMs) continue;
      const path = { nodes: [...(prior?.nodes ?? []), node.id], spans, elapsedMs };
      paths.set(node.id, path);
      if (!longest || elapsedMs > longest.elapsedMs) longest = path;
    }
  }
  return longest ? { nodes: longest.nodes, elapsedMs: longest.elapsedMs } : null;
}

/** Reconstruct a receipt from its own append-only observations, including interleaved siblings. */
class Accounting {
  private readonly ledger = new DeadlineLedger();
  readonly work = new Map<string, Contribution>();
  private readonly actors = new Map<string, string>();
  private readonly revisions: unknown[] = [];
  private nodes: Node[] = [];
  private original?: string[];
  private final?: string;
  private delivered?: number;
  private heldAt?: number;

  /** A task-wide verdict is charged only after the finishing contribution enters assembly. */
  accept(record: Observation, frame?: JournalEvent) {
    if (!record) return;
    if (frame) this.ledger.observe(frame);
    if (record.outcome?.kind === 'blocked')
      this.heldAt = frame?.timestamp ? Date.parse(frame.timestamp) : undefined;
    if (record.plan?.milestones) {
      this.nodes = record.plan.milestones;
      this.original ??= record.graph?.original ?? this.nodes.map((n) => n.id);
      if (record.graph) this.revisions.push(revision(record.graph));
    }
    const { milestoneTiming: clock, milestoneClosed: closure } = record;
    if (clock?.final) this.final = clock.node;
    if (clock?.phase === 'delivered') this.delivered = clock.at;
    if (clock?.phase === 'reopened' || clock?.phase === 'dispatched') this.final = undefined;
    const id = clock?.node ?? closure?.id ?? this.identify(record) ?? this.final;
    if (!id) return;
    const item = this.work.get(id) ?? new Contribution();
    this.work.set(id, item);
    if (record.nativeStarted) this.actors.set(record.nativeStarted.activation, id);
    if (frame) item.frames.push(frame);
    if (clock) item.record(clock, this.heldAt);
    if (closure) item.closure = closure;
  }

  /** Resolve activation continuations when the resumed worker has no in-memory cursor. */
  private identify(r: Observation) {
    const key = r.nativeEvent?.activation ?? r.nativeFinished?.activation;
    return (
      r.contributionNode ??
      r.milestoneIntegrated?.node ??
      r.milestoneThread?.milestone ??
      r.nativeStarted?.milestone ??
      r.repair?.milestone ??
      r.feedback?.requester ??
      (key ? this.actors.get(key) : undefined)
    );
  }

  /** Only the closing node needs a live scorecard. Remaining nodes are summarized on delivery. */
  closing(id: string, at: number) {
    const node = this.nodes.find((n) => n.id === id);
    return node && this.work.get(id)?.report(node, at, this.ledger);
  }

  /** A producer's checkpoint alone cannot deliver the assembled public scenario. */
  private behaviors(commit?: string) {
    const scenarios = new Map<
      string,
      { before: string; action: string; after: string; writers: Set<string> }
    >();
    for (const { id, behavior } of this.nodes) {
      if (!behavior) continue;
      const { before, action, after, effects } = behavior;
      const key = JSON.stringify([before, action, after]);
      const group = scenarios.get(key) ?? { before, action, after, writers: new Set<string>() };
      group.writers.add(id);
      for (const { writer } of effects) group.writers.add(writer);
      scenarios.set(key, group);
    }
    return [...scenarios.values()].map(({ writers, ...scenario }) => {
      const contributions = [...writers];
      const pending = contributions.filter((id) => !this.work.get(id)?.closure);
      return { ...scenario, contributions, pending, delivered: Boolean(commit && !pending.length) };
    });
  }

  /** Keep accepted original outcomes separate from graph additions and failed landings. */
  report(frames: JournalEvent[], now: number, outcome?: { kind?: string; commit?: string }) {
    const milestones = Object.fromEntries(
      this.nodes.flatMap((n) => {
        const item = this.work.get(n.id);
        return item ? [[n.id, item.report(n, now, this.ledger)] as const] : [];
      }),
    );
    const acceptedOriginal = (this.original ?? []).filter((id) => this.work.get(id)?.closure);
    const starts = Object.values(milestones).flatMap((m) => m.startedAt ?? []);
    const chargedUntil = this.delivered ?? now;
    const economics = measured(frames, now);
    const commit = outcome?.kind === 'merged' ? outcome.commit : undefined;
    return {
      commit,
      acceptedOriginal,
      behaviors: this.behaviors(commit),
      original: this.original,
      graph: this.revisions,
      milestones,
      elapsedMs: starts.length ? chargedUntil - Math.min(...starts) : null,
      criticalPath: criticalPath(this.nodes, this.work, chargedUntil),
      ...economics,
      estimatedUsdPerDeliveredOriginal:
        commit && acceptedOriginal.length && economics.cost.estimate !== null
          ? economics.cost.estimate / acceptedOriginal.length
          : null,
    };
  }
}

function revision({ version, cause, added, affected }: NonNullable<Observation['graph']>) {
  return { version, reason: cause?.kind, added, affected };
}

function replay(frames: JournalEvent[]) {
  const data = new Accounting();
  for (const frame of frames) data.accept(frame.observation as Observation, frame);
  return data;
}

/** Rebuild the same measurement from durable evidence without touching live workers. */
export function engineeringReport(frames: JournalEvent[], now: number, outcome?: unknown) {
  return replay(frames).report(frames, now, outcome as { kind?: string; commit?: string });
}

export function scoredClosure(event: unknown, timeline: () => JournalEvent[]) {
  const record = event as Observation;
  const id = record?.milestoneClosed?.id;
  if (!id) return event;
  const data = replay(timeline());
  data.accept(record);
  return {
    ...record,
    milestoneScorecard: data.closing(id, record.milestoneTiming?.at ?? Date.now()),
  };
}
