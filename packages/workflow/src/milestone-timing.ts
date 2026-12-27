import { handoffReady } from './milestone-graph.js';
import type { Plan } from '../../direction/src/index.js';
import type { TaskSession, TaskOutcome } from './services.js';
import { stopped } from './services.js';

export interface MilestoneTiming {
  phase: 'submitted' | 'ready' | 'dispatched' | 'reopened' | 'accepted' | 'delivered' | 'expired';
  node?: string;
  at: number;
  startedAt?: number;
  deadline?: number;
  target?: number;
  queuedMs?: number;
  elapsedMs?: number;
  overTarget?: boolean;
  final?: boolean;
}
type Policy = { targetMinutes: number; hardMinutes: number };
type Running = Required<Pick<MilestoneTiming, 'startedAt' | 'deadline' | 'target'>> & {
  node?: string;
};

/** Replay the original clocks by node, independent of a plan's current order and activity cursor. */
export class MilestoneTimers {
  private readonly ready = new Map<string, number>();
  private readonly running = new Map<string | undefined, Running>();
  private readonly dispatched = new Map<string, Running>();
  private expired?: MilestoneTiming;
  private readonly controller = new AbortController();
  private timer?: NodeJS.Timeout;
  readonly signal: AbortSignal;

  /** Charge time before admission to the first dispatch, including on recovery. */
  constructor(
    private readonly session: TaskSession,
    private readonly policy: Policy,
    submitted: number,
    parent: AbortSignal,
  ) {
    this.signal = AbortSignal.any([parent, this.controller.signal]);
    const history = session.history?.() ?? [];
    const events = history.flatMap((e) => ('milestoneTiming' in e ? [e.milestoneTiming] : []));
    if (events.length) {
      if (events[0]?.phase !== 'submitted') throw Error('Missing submission timing');
      for (const event of events) this.restore(event);
    } else {
      const invocation = history.find((e) => 'invocation' in e);
      const at = invocation ? Date.parse(invocation.invocation.startedAt) : submitted;
      this.record({ phase: 'submitted', at, ...this.start(at) });
    }
  }

  /** Calculate both thresholds from one immutable start. */
  private start(startedAt: number) {
    return {
      startedAt,
      deadline: startedAt + this.policy.hardMinutes * 60_000,
      target: startedAt + this.policy.targetMinutes * 60_000,
    };
  }

  /** Replay a trusted transition without starting a fresh timer. */
  private restore(event: MilestoneTiming) {
    const { phase, node, at, startedAt, deadline, target } = event;
    if (!Number.isSafeInteger(at)) throw Error('Invalid milestone timestamp');
    if (phase === 'ready' && node) this.ready.set(node, at);
    if (phase === 'submitted' || phase === 'dispatched') {
      if (
        startedAt === undefined ||
        deadline === undefined ||
        target === undefined ||
        !Number.isSafeInteger(deadline) ||
        !Number.isSafeInteger(target) ||
        !(deadline >= target && target > startedAt)
      )
        throw Error('Invalid milestone clock');
      if (node) {
        if (this.dispatched.has(node)) throw Error('Duplicate milestone dispatch: ' + node);
        this.dispatched.set(node, { startedAt, deadline, target, node });
        this.running.delete(undefined);
      }
      this.running.set(node, { startedAt, deadline, target, node });
    }
    if (phase === 'reopened' && node) {
      const original = this.dispatched.get(node);
      if (!original || this.running.has(node)) throw Error('Invalid milestone rewind: ' + node);
      this.running.set(node, original);
    }
    if ((phase === 'accepted' && !event.final) || phase === 'delivered') this.running.delete(node);
    if (phase === 'expired') this.expired = event;
  }

  /** Retain a transition before activating the resulting state. */
  private record(event: MilestoneTiming) {
    this.session.record({ milestoneTiming: event });
    this.restore(event);
  }

  /** Queue time begins once delivery prerequisites are accepted, independently of AI capacity. */
  queue(plan: Plan, done: ReadonlySet<string>) {
    const at = Date.now();
    for (const node of plan.milestones) {
      const { id, dependsOn } = node;
      if (!handoffReady(node, plan.milestones, done)) continue;
      if (!done.has(id) && !this.ready.has(id) && !dependsOn?.some((parent) => !done.has(parent)))
        this.record({ phase: 'ready', node: id, at });
    }
  }

  /** Preserve suspended requester clocks when a new supplier is dispatched. */
  dispatch(node: string) {
    this.check();
    if (this.running.has(node)) return;
    if (this.dispatched.has(node)) {
      this.record({ node, phase: 'reopened', at: Date.now() });
      return this.arm();
    }
    const at = Date.now();
    const ready = this.ready.get(node);
    if (ready === undefined) throw Error('Milestone is not ready: ' + node);
    const clock = this.running.get(undefined) ?? this.start(at);
    this.record({ ...clock, node, phase: 'dispatched', at, queuedMs: at - ready });
    this.arm();
  }

  /** Retain the final node until the council, project verification and publication finish. */
  accept(node: string, final: boolean) {
    this.check();
    const clock = this.running.get(node);
    if (!clock) throw Error('Missing milestone clock: ' + node);
    const event = { ...measurement(clock), phase: 'accepted', final } as const;
    this.restore(event);
    this.arm();
    return event;
  }

  /** Find the earliest active deadline, including suspended requesters. */
  private next() {
    let first: Running | undefined;
    for (const value of this.running.values())
      if (!first || value.deadline < first.deadline) first = value;
    return first;
  }

  /** Enforce elapsed time even if the event loop was busy. */
  private check() {
    const clock = this.next();
    if (this.expired || (clock && Date.now() >= clock.deadline))
      this.expire(this.expired?.node ?? clock?.node);
    this.signal.throwIfAborted();
  }

  /** Cancel the attempt at the earliest remaining deadline. */
  private arm() {
    clearTimeout(this.timer);
    this.check();
    const clock = this.next();
    if (clock) this.timer = setTimeout(() => this.expire(clock.node), clock.deadline - Date.now());
  }

  /** Send the same stop reason to every outstanding operation. */
  private expire(node?: string) {
    this.controller.abort(Error('Milestone hard deadline reached: ' + (node ?? 'submission')));
  }

  /** Wake cooperative operations immediately and check synchronous overruns before accepting a result. */
  async guard(work: () => Promise<TaskOutcome>): Promise<TaskOutcome> {
    try {
      this.arm();
      const result = await work();
      this.check();
      if (result.kind === 'merged' || result.kind === 'satisfied') {
        for (const active of this.running.values())
          this.record({ ...measurement(active), phase: 'delivered' });
      }
      return result;
    } catch (error) {
      if (!this.controller.signal.aborted) throw error;
      const active = this.next();
      if (!this.expired && active) this.record({ ...measurement(active), phase: 'expired' });
      return stopped('failed', this.controller.signal.reason.message, this.session.evidence);
    } finally {
      clearTimeout(this.timer);
    }
  }
}

function measurement(clock: Running) {
  const at = Date.now();
  return { ...clock, at, elapsedMs: at - clock.startedAt, overTarget: at > clock.target };
}
