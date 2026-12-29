import { handoffReady } from './milestone-graph.js';
import type { Plan } from '../../direction/src/index.js';
import type { ActivityCheckpoint, TaskEvent, TaskSession, TaskOutcome } from './services.js';
import { stopped } from './services.js';

export interface ProbeResolution {
  deferredReplay?: { head: string; authority: string };
  ordinal: number;
  activation: ActivityCheckpoint;
  log: string;
}

export interface MilestoneTiming {
  priorDeadline?: number;
  probe?: ProbeResolution;
  answer?: Pick<ProbeResolution, 'ordinal' | 'activation'>;
  evidence?: string;
  phase:
    | 'trial'
    | 'submitted'
    | 'ready'
    | 'dispatched'
    | 'reopened'
    | 'accepted'
    | 'delivered'
    | 'expired';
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
type Trial = NonNullable<Awaited<ReturnType<NonNullable<TaskSession['isolatedTrial']>>>>;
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
    trial?: Trial,
  ) {
    this.signal = AbortSignal.any([parent, this.controller.signal]);
    const history = session.history?.() ?? [];
    const events = history.flatMap((e) => ('milestoneTiming' in e ? [e.milestoneTiming] : []));
    if (events.length) {
      if (events[0]?.phase !== 'submitted') throw Error('Missing submission timing');
      for (const event of events) this.restore(event);
      if (trial) this.admitTrial(trial, events, history);
    } else {
      if (trial?.answer) this.rejectTrial(trial, 'Missing submission timing');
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
    const { phase, node } = event;
    this.restoreStart(event);
    if (phase === 'reopened' && node) {
      const original = this.dispatched.get(node);
      if (!original || this.running.has(node)) throw Error('Invalid milestone rewind: ' + node);
      this.running.set(node, original);
    }
    if ((phase === 'accepted' && !event.final) || phase === 'delivered') this.running.delete(node);
    if (phase === 'expired') this.expired = event;
  }

  /** Start a separately authorized isolated attempt without erasing its predecessor. */
  private admitTrial(trial: Trial, clocks: MilestoneTiming[], history: readonly TaskEvent[]) {
    const prior = clocks.find((e) => e.phase === 'trial' && e.evidence === trial.evidence);
    if (!prior) return this.beginTrial(trial);
    // A stopped predecessor may have committed the clock without the caller acknowledgement.
    if (!trial.answer || prior.answer) return;
    const { answer, node, evidence, startedAt } = trial;
    if (
      prior.probe ||
      prior.node !== node ||
      prior.startedAt !== startedAt ||
      answer.activation.milestone !== node
    )
      this.rejectTrial(trial, 'Mismatched isolated trial answer');
    trial.prepareAnswer?.();
    if (!history.some((e) => 'recoveredAnswer' in e && e.recoveredAnswer.evidence === evidence))
      this.session.record({ recoveredAnswer: { ...answer, evidence } });
  }

  /** Reopen a rejected input without treating write or worker failures as invalid replies. */
  private rejectTrial(trial: Trial, reason: string): never {
    const error = Error(reason);
    trial.rejectAnswer?.(error);
    throw error;
  }

  /** Persist the admitted trial and caller together before any agent work. */
  private beginTrial(trial: Trial) {
    const { node, evidence, startedAt } = trial;
    const clock = this.running.get(node);
    if (
      !this.matchesExpiry(node, trial.priorDeadline, startedAt) ||
      !clock ||
      this.running.size !== 1 ||
      !evidence ||
      !Number.isSafeInteger(startedAt) ||
      startedAt <= clock.startedAt ||
      startedAt > Date.now()
    )
      this.rejectTrial(trial, 'Invalid isolated trial boundary');
    trial.prepareAnswer?.();
    this.record({
      phase: 'trial',
      at: startedAt,
      node,
      evidence,
      ...(trial.priorDeadline !== undefined && { priorDeadline: trial.priorDeadline }),
      probe: trial.probe,
      ...(trial.answer && { answer: trial.answer }),
      ...this.start(startedAt),
    });
  }

  /** A failed trial can only be followed by a distinct authorization for its exact expiry. */
  private matchesExpiry(node: string, prior: number | undefined, start: number) {
    if (!this.expired) return prior === undefined;
    return (
      prior !== undefined &&
      this.expired.node === node &&
      this.expired.deadline === prior &&
      start > this.expired.at
    );
  }

  /** Keep historical expirations intact except at an exact independent trial boundary. */
  private restoreTrial({ node, evidence, at, startedAt, priorDeadline }: MilestoneTiming) {
    if (
      !node ||
      !evidence ||
      !this.running.has(node) ||
      at !== startedAt ||
      !this.matchesExpiry(node, priorDeadline, at)
    )
      throw Error('Unbound trial');
    this.expired = undefined;
    this.dispatched.delete(node);
  }

  /** Rebuild admission timestamps for one durably recorded clock. */
  private restoreStart(event: MilestoneTiming) {
    const { phase, node, at, startedAt, deadline, target } = event;
    if (!Number.isSafeInteger(at)) throw Error('Invalid milestone timestamp');
    if (phase === 'ready' && node) this.ready.set(node, at);
    if (phase === 'trial') this.restoreTrial(event);
    if (phase === 'submitted' || phase === 'dispatched' || phase === 'trial') {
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
