import type { JournalEvent } from './index.js';

interface Observation {
  plan?: { milestones?: { id: string }[] };
  position?: { completed: number; accepted?: readonly string[] };
  milestoneTiming?: {
    node?: string;
    phase: string;
    at: number;
    startedAt?: number;
    final?: boolean;
    queuedMs?: number;
  };
  hostRuntime?: { image: string };
  assignmentGraph?: unknown;
  taskInterruption?: { route: string };
  architectureAdoption?: unknown;
  repair?: unknown;
  outcome?: { kind: string };
}

/** Attribute elapsed time to a stable assignment across supplier work and restarts. Durations overlap. */
export class AssignmentMeasurements {
  private original?: string[];
  private order: string[] = [];
  private readonly seen = new Set<string>();
  private readonly started = new Map<string, number | null>();
  private readonly finished = new Map<string, number | null>();
  private completed = 0;
  private timed = false;
  private readonly queues = new Map<string, number>();
  private readonly awaitingDelivery = new Set<string>();
  private image?: string;
  private changes = 0;
  private replayed = false;
  private adoptions = 0;
  private repairs = 0;
  private readonly interruptions: string[] = [];

  /** Consume the same ordered top-level frames as the task wall clock. */
  accept(frame: JournalEvent, at: number | null) {
    if (frame.parent !== undefined) return;
    const record = frame.observation as Observation | null;
    if (!record) return;
    if (record.assignmentGraph) this.replayed = true;
    if (record.architectureAdoption) this.adoptions++;
    if (record.repair) this.repairs++;
    if (record.taskInterruption) this.interruptions.push(record.taskInterruption.route);
    const image = record.hostRuntime?.image;
    if (image && this.image && this.image !== image) this.changes++;
    if (image) this.image = image;
    if (Array.isArray(record.plan?.milestones)) {
      this.order = record.plan.milestones.map((m) => m.id);
      this.original ??= this.order;
      for (const id of this.order) this.seen.add(id);
    }
    if (record.milestoneTiming) this.clock(record.milestoneTiming);
    if (record.position) this.advance(record.position, at);
    const current = this.order[this.completed];
    if (!this.timed && current && !this.started.has(current)) this.started.set(current, at);
  }

  /** Keep the submission charge, exclude later queue waits and carry the final deadline into delivery. */
  private clock({
    phase,
    node,
    startedAt,
    queuedMs,
    at,
    final,
  }: NonNullable<Observation['milestoneTiming']>) {
    this.timed = true;
    if (!node) return;
    if (phase === 'dispatched' || phase === 'trial') {
      this.started.set(node, startedAt ?? null);
      if (queuedMs !== undefined) this.queues.set(node, queuedMs);
    }
    if (phase === 'accepted' && final) this.awaitingDelivery.add(node);
    if (phase === 'delivered') {
      this.awaitingDelivery.delete(node);
      this.finished.set(node, at);
    }
  }

  /** A rewind revokes completion without resetting the assignment clock. */
  private advance(
    { completed, accepted }: NonNullable<Observation['position']>,
    at: number | null,
  ) {
    if (!Number.isSafeInteger(completed) || completed < 0 || completed > this.order.length) return;
    const done = new Set(accepted ?? this.order.slice(0, completed));
    for (const id of this.finished.keys())
      if (!done.has(id)) {
        this.finished.delete(id);
        this.awaitingDelivery.delete(id);
      }
    for (const id of done)
      if (this.order.includes(id) && !this.finished.has(id)) this.finished.set(id, at);
    this.completed = completed;
  }

  /** Preserve missing timestamps and report assistance signals independently of acceptance. */
  snapshot(now: number) {
    if (!this.original) return;
    const elapsedMs = Object.fromEntries(
      [...this.started].map(([id, start]) => {
        const end =
          this.finished.has(id) && !this.awaitingDelivery.has(id) ? this.finished.get(id) : now;
        return [id, start == null || end == null ? null : end - start];
      }),
    );
    return {
      original: [...this.original],
      inserted: [...this.seen].filter((id) => !this.original!.includes(id)),
      accepted: [...this.finished.keys()],
      elapsedMs,
      ...(this.queues.size && { queuedMs: Object.fromEntries(this.queues) }),
      runtimeChanges: this.changes,
      suppliedPlan: this.replayed,
      adoptions: this.adoptions,
      repairs: this.repairs,
      interruptions: [...this.interruptions],
    };
  }
}
