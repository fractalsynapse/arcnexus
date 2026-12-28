import type { Milestone, Plan } from '../../direction/src/index.js';
import type { PlanningContext } from './assembly.js';
import { verificationScope } from './adopted-activity-plan.js';
import { readyMilestones } from './milestone-graph.js';
import type { MilestoneTimers } from './milestone-timing.js';
import { withStewardContribution } from '../../execution/src/index.js';
import { unmeasured, type ActivityCheckpoint, type TaskOutcome } from './services.js';

type Outcome = TaskOutcome | ActivityCheckpoint | undefined;
interface Schedule {
  plan: Plan;
  accepted: ReadonlySet<string>;
  timing?: MilestoneTimers;
  run(node: Milestone): Promise<Outcome>;
}
type Event =
  | { checking: true }
  | { node: string; value: Outcome }
  | { limit: number | undefined }
  | { error: unknown };

function capacity(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid active agent limit');
  return value;
}

function exclusive({ input, session }: PlanningContext, node: Milestone) {
  const flow = session.capture.components[node.owner]?.activityFlow;
  return Boolean(
    input.planning ||
    input.guide ||
    input.contributor ||
    input.inbox ||
    node.contract ||
    node.catalogPaths ||
    (node.contribution && flow?.sequences?.[node.contribution]?.contractOnly),
  );
}

/** Keep unstarted work off its clock until a slot opens. A revision drains in-flight siblings. */
export class Dispatch {
  private readonly active = new Map<string, Promise<Event>>();
  private readonly decisions: Exclude<Outcome, undefined>[] = [];
  private readonly controller = new AbortController();
  private readonly checking = new Set<string>();
  private wake?: () => void;
  private limit = 1;
  private serial = false;
  private draining = false;
  private change?: Promise<Event>;

  /** Run against one fixed graph and authority. */
  constructor(
    private readonly context: PlanningContext,
    private readonly schedule: Schedule,
  ) {}

  /** Follow project changes even while a previous turn is still running. */
  async run() {
    const { session, signal } = this.context;
    const stop = AbortSignal.any([signal, this.controller.signal]);
    const stream = session.agentLimits?.(stop)[Symbol.asyncIterator]();
    try {
      if (stream) {
        const initial = await stream.next();
        if (initial.done) throw Error('Missing initial project agent limit');
        this.limit = capacity(initial.value);
        this.listen(stream);
      }
      do {
        signal.throwIfAborted();
        if (!this.draining) this.admit();
        if (!this.active.size) break;
        const event = await this.next(!!stream);
        this.advance(event, stream);
      } while (this.active.size);
      return this.decisions;
    } finally {
      this.controller.abort();
      await Promise.allSettled(this.active.values());
      await stream?.return?.();
    }
  }

  /** Keep a single outstanding subscription, including while all slots are occupied. */
  private listen(source: AsyncIterator<number>) {
    this.change = source.next().then(
      ({ done, value }) => ({ limit: done ? undefined : value }),
      (error) => ({ error }),
    );
  }

  /** Apply slot changes to new admissions only. Never cancel a turn on a decrease. */
  private advance(event: Event, stream?: AsyncIterator<number>) {
    if ('checking' in event) return;
    if ('error' in event) throw event.error;
    if ('limit' in event) {
      if (event.limit === undefined) this.change = undefined;
      else {
        this.limit = capacity(event.limit);
        this.listen(stream!);
      }
      return;
    }
    this.active.delete(event.node);
    if (event.value) this.decisions.push(event.value);
    this.draining ||= Boolean(event.value) || !this.schedule.accepted.has(event.node);
  }

  /** Attribute every journal observation to its scheduled contribution, including scope setup. */
  private async start(node: Milestone): Promise<Event> {
    const { session } = this.context;
    const measure = session.measure?.bind(session) ?? unmeasured;
    try {
      const value = await withStewardContribution(
        node,
        () => measure('milestone', () => this.schedule.run(node)),
        session.agentLimits
          ? (active) => {
              if (active) {
                this.checking.add(node.id);
                this.wake?.();
              } else this.checking.delete(node.id);
            }
          : undefined,
      );
      return { node: node.id, value };
    } catch (error) {
      return { error };
    }
  }

  /** Resume only the requesting assignment while its shared authority decision is outstanding. */
  private pendingReview(ready: readonly Milestone[]) {
    const saved = this.context.session
      .history?.()
      .findLast((e) => 'position' in e)?.verificationReview;
    const candidates = saved?.requester
      ? ready.filter((node) => node.id === saved.requester)
      : ready;
    if (saved && !candidates.length && !this.active.size)
      throw Error('Verification requester unavailable');
    return { saved, candidates };
  }

  /** Serialize changes to shared authority. Release a dependent as soon as its own parents close. */
  private admit() {
    const { plan, accepted, timing } = this.schedule;
    timing?.queue(plan, accepted);
    if (this.serial || this.active.size - this.checking.size >= this.limit) return;
    const active = [...this.active.keys()].filter((id) => !accepted.has(id));
    const ready = readyMilestones(
      this.context.session.capture,
      plan.milestones,
      [...accepted],
      active,
    );
    if (!ready.length && !this.active.size && accepted.size !== plan.milestones.length)
      throw Error('No ready milestone in unfinished execution graph');
    const { saved, candidates } = this.pendingReview(ready);
    for (const node of candidates) {
      const only =
        saved ||
        exclusive(this.context, node) ||
        verificationScope(this.context, plan, node, accepted);
      if (only && this.active.size) break;
      this.serial = Boolean(only);
      timing?.dispatch(node.id);
      this.active.set(node.id, this.start(node));
      if (only || this.active.size - this.checking.size >= this.limit) break;
    }
  }

  /** Wake when capacity changes, a sibling completes or a formal check begins. */
  private async next(stream: boolean) {
    const pending = [...this.active.values()];
    if (this.change) pending.push(this.change);
    if (stream)
      pending.push(
        new Promise<Event>((resolve) => {
          this.wake = () => resolve({ checking: true });
        }),
      );
    const event = await Promise.race(pending);
    this.wake = undefined;
    return event;
  }
}
