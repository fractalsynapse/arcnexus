import { ExecutionGraph } from './execution-graph.js';
import { AssignmentMeasurements } from './assignment-measurements.js';
import { profilePricing } from '../../architecture/src/index.js';
import type { JournalEvent } from './index.js';

const usageFields = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
] as const;

type UsageField = (typeof usageFields)[number];
type Usage = Record<UsageField, { reported: number | null; missingTurns: number }>;

type Cache = ReturnType<typeof emptyCache>;

interface Profile {
  pricing?: ReturnType<typeof profilePricing.parse>;
  cache: { firstInference: Cache; overall: Cache };
  profile: string | null;
  model: string | null;
  reasoning: string | null;
  activations: number;
  finishedActivations: number;
  failedActivations: number;
  incompleteActivations: number;
  activationsWithoutUsage: number;
  durationMs: number;
  usage: Usage;
}

type Transition = {
  conversation: string | null;
  previousModel: string | null;
  model: string;
  turns: number;
  finished: number;
  failures: number;
  durationMs: number;
  cache: Profile['cache'];
  output: Usage['output_tokens'];
};

type Counters = Partial<Record<UsageField, number>>;
interface Activation {
  pending?: Counters;
  latest?: Counters;
  thread?: { id: string; ordinal: number };
  conversation?: string;
  transition?: Transition;
  run: number;
  profile: Profile;
  startedAt: number | null;
  usageObserved: boolean;
}

interface NativeRecord {
  nativeStarted?: {
    pricing?: unknown;
    activation: string;
    conversation?: string;
    profile?: string;
    model?: string;
    reasoning?: string;
  };
  nativeEvent?: {
    activation: string;
    kind: string;
    event?: {
      type?: string;
      model?: string;
      previousModel?: string;
      ordinal?: number;
      threadId?: string;
      usageBasis?: string;
      total?: Record<string, unknown>;
      firstInference?: { inputTokens?: unknown; cachedInputTokens?: unknown };
      usage?: Partial<Record<UsageField, unknown>>;
    };
  };
  nativeFinished?: { activation: string; durationMs: number; failure?: unknown };
  nativeInvocation?: unknown;
  invocation?: { startedAt: string };
  outcome?: unknown;
}

type MeasuredAttempt = { run: number; startedAt: number; lastAt: number; ended: boolean };

/** Derive live or replayed accounting from canonical events without another persistent store or budget. */
export class RunMeasurements {
  private readonly assignments = new AssignmentMeasurements();
  private readonly graph = new ExecutionGraph();
  private readonly transitions = new Map<string, Transition>();
  private readonly profiles = new Map<string, Profile>();
  private readonly observed = new Map<string, Counters>();
  private readonly counters = new Map<string, Partial<Record<UsageField, number>>>();
  private readonly active = new Map<string, Activation>();
  private sequence?: bigint;
  private startedAt: number | null = null;
  private endedAt: number | null = null;
  private attempt?: MeasuredAttempt;
  private priorProcessingMs = 0;
  private historicalUnmeasuredActivations = 0;

  /** Optionally expose a cumulative snapshot at each actual provider usage report. */
  constructor(private readonly report?: (frame: JournalEvent, usage: Usage) => void) {}

  /** Consume ordered durable events once, retaining missing measurements as unknown. */
  accept(frame: JournalEvent) {
    const sequence = BigInt(frame.sequence);
    if (this.sequence !== undefined && sequence <= this.sequence) return false;
    this.sequence = sequence;
    const at = frame.timestamp === null ? null : Date.parse(frame.timestamp);
    const record = frame.observation as NativeRecord | null;
    this.measureWall(frame, at, record);
    this.assignments.accept(frame, at);
    if (record && frame.parent === undefined)
      this.graph.accept(frame.observation as Parameters<ExecutionGraph['accept']>[0]);
    if (record?.nativeInvocation) this.historicalUnmeasuredActivations++;
    if (record?.nativeStarted) this.start(record.nativeStarted, at, frame.run);
    if (record?.nativeEvent?.event?.type === 'thread/tokenUsage/updated')
      this.sample(record.nativeEvent);
    if (record?.nativeEvent?.event?.type === 'turn.completed' && this.usage(record.nativeEvent))
      this.report?.(frame, totalUsage([...this.profiles.values()].map(({ usage }) => usage)));
    if (record?.nativeEvent?.event?.type === 'thread.model') this.transition(record.nativeEvent);
    if (record?.nativeFinished) this.finish(record.nativeFinished);
    if (record?.outcome) this.interrupt(frame.run);
    return true;
  }

  /** Preserve the calendar span and measure processing only during foreground attempts. */
  private measureWall(frame: JournalEvent, at: number | null, record: NativeRecord | null) {
    if (this.startedAt === null && at !== null) this.startedAt = at;
    if (frame.parent !== undefined || at === null) return;
    const invoked = record?.invocation ? Date.parse(record.invocation.startedAt) : at;
    const start = Number.isFinite(invoked) ? Math.min(at, invoked) : at;
    this.startedAt = Math.min(this.startedAt ?? start, start);
    if (this.attempt?.run !== frame.run) {
      if (this.attempt) this.priorProcessingMs += this.attempt.lastAt - this.attempt.startedAt;
      this.attempt = { run: frame.run, startedAt: start, lastAt: at, ended: false };
      this.endedAt = null;
    }
    if (this.attempt.ended) return;
    this.attempt.startedAt = Math.min(this.attempt.startedAt, start);
    this.attempt.lastAt = at;
    if (record?.outcome) {
      this.attempt.ended = true;
      this.endedAt = at;
    }
  }

  /** Render an independent current snapshot with inclusive native time separated from run wall time. */
  snapshot(now = Date.now()) {
    const profiles = [...this.profiles.values()].map((profile) =>
      this.profileSnapshot(profile, now),
    );
    const observedNativeElapsedMs = profiles.reduce(
      (sum, profile) => sum + profile.observedElapsedMs,
      0,
    );
    return {
      taskGraph: this.graph.snapshot(),
      assignments: this.assignments.snapshot(this.endedAt ?? now),
      wallElapsedMs: this.startedAt === null ? null : (this.endedAt ?? now) - this.startedAt,
      processingElapsedMs: this.processingElapsed(now),
      nativeElapsedMs: profiles.some((profile) => profile.elapsedMs === null)
        ? null
        : observedNativeElapsedMs,
      observedNativeElapsedMs,
      usage: totalUsage(profiles.map(({ usage }) => usage)),
      cache: cacheSummary(profiles),
      transitions: [...this.transitions.values()].map((entry) => ({
        ...entry,
        output: { ...entry.output },
        cache: cacheSummary([entry]),
      })),
      historicalUnmeasuredActivations: this.historicalUnmeasuredActivations,
      cost: estimateCost(profiles, this.historicalUnmeasuredActivations),
      profiles,
    };
  }

  /** Add the current attempt to completed processing spans without counting the gaps. */
  private processingElapsed(now: number) {
    const attempt = this.attempt;
    return attempt
      ? this.priorProcessingMs + (attempt.ended ? attempt.lastAt : now) - attempt.startedAt
      : null;
  }

  /** Attribute each activation to the exact alias, resolved model and reasoning configuration. */
  private start(start: NonNullable<NativeRecord['nativeStarted']>, at: number | null, run: number) {
    const record = this.resolveProfile(start);
    record.activations++;
    this.active.set(start.activation, {
      run,
      profile: record,
      conversation: start.conversation,
      startedAt: at,
      usageObserved: false,
    });
  }

  /** Keep observations with different approved rates separate, even under the same alias. */
  private resolveProfile(start: NonNullable<NativeRecord['nativeStarted']>) {
    const { profile = null, model = null, reasoning = null } = start;
    const rates = profilePricing.safeParse(start.pricing).data;
    const pricing = rates?.model === model ? rates : undefined;
    const key = JSON.stringify([profile, model, reasoning, pricing]);
    let record = this.profiles.get(key);
    if (!record) {
      record = {
        profile,
        model,
        reasoning,
        ...(pricing ? { pricing } : {}),
        activations: 0,
        finishedActivations: 0,
        failedActivations: 0,
        incompleteActivations: 0,
        activationsWithoutUsage: 0,
        durationMs: 0,
        usage: emptyUsage(),
        cache: { firstInference: emptyCache(), overall: emptyCache() },
      };
      this.profiles.set(key, record);
    }
    return record;
  }

  /** Attribute only confirmed turns. A null predecessor means a new thread. */
  private transition({ activation, event }: NonNullable<NativeRecord['nativeEvent']>) {
    const active = this.active.get(activation);
    if (
      !active ||
      active.transition ||
      !event?.ordinal ||
      !event.model ||
      active.profile.model !== event.model
    )
      return;
    if (event.threadId) active.thread = { id: event.threadId, ordinal: event.ordinal };
    const model = event.model,
      previousModel = event.previousModel ?? null,
      conversation = active.conversation ?? null;
    const key = JSON.stringify([conversation, previousModel, model]);
    const entry = this.transitions.get(key) ?? {
      conversation,
      previousModel,
      model,
      turns: 0,
      finished: 0,
      failures: 0,
      durationMs: 0,
      cache: { firstInference: emptyCache(), overall: emptyCache() },
      output: { reported: null, missingTurns: 0 },
    };
    entry.turns++;
    this.transitions.set(key, entry);
    active.transition = entry;
  }

  /** Old App Server conversations began at ordinal one with a cumulative report on resume.
   * Later ordinals already carried deltas. Current Hosts mark turn increments explicitly. */
  private increment(active: Activation, event: NonNullable<NativeRecord['nativeEvent']>['event']) {
    const usage = event?.usage,
      thread = active.thread;
    if (!usage || !thread || event.usageBasis === 'turn') return usage;
    const totals = this.counters.get(thread.id) ?? {};
    const result = { ...usage };
    for (const field of usageFields) {
      const n = usage[field];
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) continue;
      const previous = totals[field] ?? 0;
      if (thread.ordinal === 1) {
        result[field] = n >= previous ? n - previous : undefined;
        totals[field] = n;
      } else totals[field] = previous + n;
    }
    this.counters.set(thread.id, totals);
    return result;
  }

  /** Keep only the latest uncommitted sample. Older Hosts recorded thread totals alone. */
  private sample({ activation, event }: NonNullable<NativeRecord['nativeEvent']>) {
    const active = this.active.get(activation);
    if (!event?.threadId || !active?.thread || active.thread.id !== event.threadId || !event.total)
      return;
    const prior = this.observed.get(event.threadId);
    const latest: Counters = {},
      pending: Counters = {};
    for (const field of usageFields) {
      const value =
        event.total[field.replace(/_(.)/g, (_, letter: string) => letter.toUpperCase())];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) continue;
      latest[field] = value;
      const previous = prior?.[field];
      const delta = event.usage
        ? event.usage[field]
        : previous !== undefined
          ? value - previous
          : undefined;
      if (typeof delta === 'number' && Number.isSafeInteger(delta) && delta >= 0)
        pending[field] = delta;
    }
    active.latest = latest;
    active.pending = pending;
  }

  /** A disconnect can close an activation without a turn completion notification. */
  private settle(activation: string, active: Activation) {
    if (active.pending)
      this.usage({
        activation,
        kind: 'interruption',
        event: { usage: active.pending, usageBasis: 'turn' },
      });
  }

  /** Account for each reported category independently; cached and reasoning subsets are never added twice. */
  private usage(event: NonNullable<NativeRecord['nativeEvent']>) {
    const active = this.active.get(event.activation);
    if (!active) return;
    if (active.thread && active.latest) this.observed.set(active.thread.id, active.latest);
    delete active.pending;
    delete active.latest;
    active.usageObserved = true;
    const { firstInference } = event.event ?? {};
    const usage = this.increment(active, event.event!);
    for (const entry of [active.profile, active.transition]) {
      if (!entry) continue;
      countCache(
        entry.cache.firstInference,
        firstInference?.inputTokens,
        firstInference?.cachedInputTokens,
      );
      countCache(entry.cache.overall, usage?.input_tokens, usage?.cached_input_tokens);
    }
    if (active.transition) addCounter(active.transition.output, usage?.output_tokens);
    for (const key of usageFields) addCounter(active.profile.usage[key], usage?.[key]);
    return event.event?.usage != null;
  }

  /** Retain actual failures and explicitly count invocations whose provider supplied no usage. */
  private finish(end: NonNullable<NativeRecord['nativeFinished']>) {
    const active = this.active.get(end.activation);
    if (!active) return;
    this.settle(end.activation, active);
    if (active.transition) {
      active.transition.finished++;
      active.transition.durationMs += end.durationMs;
      if (end.failure !== undefined) active.transition.failures++;
    }
    active.profile.finishedActivations++;
    if (end.failure !== undefined) active.profile.failedActivations++;
    if (!active.usageObserved) active.profile.activationsWithoutUsage++;
    active.profile.durationMs += end.durationMs;
    this.active.delete(end.activation);
  }

  /** Close only this terminated attempt's unfinished observations without inventing provider completion or duration. */
  private interrupt(run: number) {
    for (const [id, active] of this.active) {
      if (active.run !== run) continue;
      this.settle(id, active);
      active.profile.incompleteActivations++;
      if (!active.usageObserved) active.profile.activationsWithoutUsage++;
      this.active.delete(id);
    }
  }

  /** Include ongoing activation time without mutating or double-counting completed observations. */
  private profileSnapshot(profile: Profile, now: number) {
    const active = [...this.active.values()].filter((entry) => entry.profile === profile);
    const running = active.reduce(
      (sum, entry) => sum + (entry.startedAt === null ? 0 : now - entry.startedAt),
      0,
    );
    const unknownActiveDurations = active.filter(({ startedAt }) => startedAt === null).length;
    const observedElapsedMs = profile.durationMs + running;
    return {
      ...profile,
      estimatedUsd: pricedUsage(profile),
      cache: cacheSummary([profile]),
      usage: totalUsage([profile.usage]),
      activeActivations: active.length,
      elapsedMs: profile.incompleteActivations || unknownActiveDurations ? null : observedElapsedMs,
      observedElapsedMs,
      unknownActiveDurations,
    };
  }
}

/** Keep the provider's separate accounting fields with explicit unreported values. */
function emptyUsage(): Usage {
  return Object.fromEntries(
    usageFields.map((field) => [field, { reported: null, missingTurns: 0 }]),
  ) as Usage;
}

/** Compute totals from per-profile observations instead of maintaining a duplicate mutable aggregate. */
export function totalUsage(values: readonly Usage[]): Usage {
  const result = emptyUsage();
  for (const value of values)
    for (const field of usageFields) {
      const tally = value[field];
      if (tally.reported !== null)
        result[field].reported = (result[field].reported ?? 0) + tally.reported;
      result[field].missingTurns += tally.missingTurns;
    }
  return result;
}

function addCounter(tally: Usage[UsageField], value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value))
    tally.reported = (tally.reported ?? 0) + value;
  else tally.missingTurns++;
}

function emptyCache() {
  return { input: 0, cached: 0, measuredTurns: 0, missingTurns: 0 };
}

function countCache(cache: Cache, input: unknown, cached: unknown) {
  if (
    typeof input !== 'number' ||
    typeof cached !== 'number' ||
    !Number.isSafeInteger(input) ||
    !Number.isSafeInteger(cached) ||
    cached < 0 ||
    input < cached
  ) {
    cache.missingTurns++;
    return;
  }
  cache.measuredTurns++;
  cache.input += input;
  cache.cached += cached;
}

/** Weight utilization by measured input, excluding unpaired counters from both sides. */
function cacheSummary(profiles: Pick<Profile, 'cache'>[]) {
  function sum(key: keyof Profile['cache']) {
    const total = emptyCache();
    for (const profile of profiles) {
      const sample = profile.cache[key];
      total.input += sample.input;
      total.cached += sample.cached;
      total.measuredTurns += sample.measuredTurns;
      total.missingTurns += sample.missingTurns;
    }
    return { ...total, utilization: total.input ? total.cached / total.input : null };
  }
  return { firstInference: sum('firstInference'), overall: sum('overall') };
}

/** Bill cached input once and leave reasoning within output. Refuse partial observations. */
function pricedUsage(profile: Profile) {
  const { pricing, usage, activationsWithoutUsage, finishedActivations, activations } = profile;
  const {
    input_tokens: i,
    cached_input_tokens: c,
    output_tokens: o,
    cache_write_input_tokens: w,
  } = usage;
  if (
    !pricing ||
    activationsWithoutUsage ||
    finishedActivations !== activations ||
    w.reported ||
    i.missingTurns ||
    c.missingTurns ||
    o.missingTurns ||
    i.reported === null ||
    c.reported === null ||
    o.reported === null ||
    c.reported > i.reported
  )
    return null;
  const usd =
    ((i.reported - c.reported) * pricing.input +
      c.reported * pricing.cachedInput +
      o.reported * pricing.output) /
    1e6;
  return Number.isFinite(usd) ? usd : null;
}

/** Include failed work and retain each effective basis alongside the receipt estimate. */
function estimateCost(profiles: (Profile & { estimatedUsd: number | null })[], historical: number) {
  if (historical || !profiles.length || profiles.some((p) => p.estimatedUsd === null))
    return { estimate: null, reason: 'Incomplete usage or no applicable verified pricing basis' };
  return {
    estimate: profiles.reduce((sum, p) => sum + p.estimatedUsd!, 0),
    reason: 'Estimated USD from captured profile pricing',
    basis: profiles.map((p) => p.pricing),
  };
}
