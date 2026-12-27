import assert from 'node:assert/strict';
import test from 'node:test';
import * as coordination from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['regression'] } as const;

const usage = {
  input_tokens: 100,
  cached_input_tokens: 80,
  output_tokens: 20,
  reasoning_output_tokens: 5,
};

/** Verify accounting from journal observations without making model calls or pricing assumptions. */
class MeasurementScenario {
  private sequence = 0;
  readonly projection = new coordination.RunMeasurements();

  /** Supply ordered journal-shaped observations with a deterministic wall clock. */
  feed(observation: unknown, milliseconds: number, run = 1, parent?: number) {
    return this.projection.accept({
      sequence: String(++this.sequence),
      run,
      parent,
      taskID: 'task',
      goalID: 'goal',
      timestamp: new Date(milliseconds).toISOString(),
      observation,
    });
  }

  /** Record distinct profiles and a failure whose provider never supplied token usage. */
  run() {
    this.feed({ nativeStarted: { activation: 'first', profile: 'sol', model: 'model-a' } }, 1000);
    this.feed(
      {
        nativeEvent: {
          activation: 'first',
          kind: 'event',
          event: {
            type: 'turn.completed',
            usage,
          },
        },
      },
      1020,
    );
    this.feed({ nativeFinished: { activation: 'first', durationMs: 60 } }, 1060);
    this.feed(
      { nativeStarted: { activation: 'second', profile: 'terra', model: 'model-b' } },
      1070,
    );
    this.feed(
      { nativeFinished: { activation: 'second', durationMs: 20, failure: 'provider failed' } },
      1090,
    );
    this.feed({ outcome: { kind: 'blocked' } }, 1100);
    return this.projection.snapshot(2000);
  }
}

test('CO-25: whole-run and profile accounting preserves subsets, failures and unknown usage', () => {
  const result = new MeasurementScenario().run();
  assert.equal(result.cache.firstInference.utilization, null);
  assert.equal(result.cache.firstInference.missingTurns, 1);
  assert.equal(result.wallElapsedMs, 100);
  assert.equal(result.nativeElapsedMs, 80);
  assert.equal(result.usage.input_tokens.reported, 100);
  assert.equal(result.usage.cached_input_tokens.reported, 80);
  assert.equal(result.usage.output_tokens.reported, 20);
  assert.equal(result.usage.reasoning_output_tokens.reported, 5);
  assert.equal(result.usage.cache_write_input_tokens.reported, null);
  assert.equal(result.usage.cache_write_input_tokens.missingTurns, 1);
  assert.equal(result.profiles.length, 2);
  const missing = result.profiles.find((profile) => profile.profile === 'terra');
  assert(missing);
  assert.equal(missing.activationsWithoutUsage, 1);
  assert.equal(missing.failedActivations, 1);
  assert.equal(missing.usage.input_tokens.reported, null);
  assert.equal(result.cost.estimate, null);
  assert.match(result.cost.reason, /pricing|billing/i);
});

test('CO-25: an active profile reports elapsed time without inventing token usage', () => {
  const scenario = new MeasurementScenario();
  scenario.feed(
    { nativeStarted: { activation: 'active', profile: 'sol', model: 'model-a' } },
    1000,
  );
  const result = scenario.projection.snapshot(1050);
  assert.equal(result.wallElapsedMs, 50);
  assert.equal(result.nativeElapsedMs, 50);
  assert.equal(result.profiles[0]!.activeActivations, 1);
  assert.equal(result.usage.input_tokens.reported, null);
});

test('CO-25: ongoing provider observations refresh elapsed measurements while usage remains unknown', () => {
  const scenario = new MeasurementScenario();
  scenario.feed({ nativeStarted: { activation: 'ongoing', profile: 'sol' } }, 1000);
  assert.equal(
    scenario.feed(
      { nativeEvent: { activation: 'ongoing', kind: 'event', event: { type: 'item.completed' } } },
      1500,
    ),
    true,
  );
  const result = scenario.projection.snapshot(1500);
  assert.equal(result.nativeElapsedMs, 500);
  assert.equal(result.usage.input_tokens.reported, null);
});

test('CO-25: a terminated unfinished activation is incomplete rather than an ever-running historical stopwatch', () => {
  const scenario = new MeasurementScenario();
  scenario.feed({ nativeStarted: { activation: 'interrupted', profile: 'sol' } }, 1000);
  scenario.feed({ outcome: { kind: 'cancelled' } }, 1100);
  const result = scenario.projection.snapshot(2000);
  assert.equal(result.nativeElapsedMs, null);
  assert.equal(result.profiles[0]!.activeActivations, 0);
  assert.equal(result.profiles[0]!.incompleteActivations, 1);
  assert.equal(result.profiles[0]!.finishedActivations, 0);
  assert.equal(result.profiles[0]!.elapsedMs, null);
  assert.equal(result.usage.input_tokens.reported, null);
});

test('processing time stops for approval and resumes without counting the wait', () => {
  const scenario = new MeasurementScenario();
  scenario.feed({ invocation: { startedAt: new Date(900).toISOString() } }, 1000);
  scenario.feed({ nativeStarted: { activation: 'before-review' } }, 1010);
  scenario.feed({ nativeFinished: { activation: 'before-review', durationMs: 400 } }, 1410);
  scenario.feed({ outcome: { kind: 'blocked' } }, 1500);
  const waiting = scenario.projection.snapshot(3000);
  assert.equal(waiting.wallElapsedMs, 600);
  assert.equal(waiting.processingElapsedMs, 600);
  scenario.feed({ invocation: { startedAt: new Date(4000).toISOString() } }, 4010, 2);
  scenario.feed({ invocation: { startedAt: new Date(4100).toISOString() } }, 4100, 3, 2);
  scenario.feed({ outcome: { kind: 'planned' } }, 4200, 2);
  const result = scenario.projection.snapshot(9000);
  assert.equal(result.wallElapsedMs, 3300);
  assert.equal(result.processingElapsedMs, 800);
  assert.equal(result.nativeElapsedMs, 400);
});

test('first inference cache utilization is independent of whole-turn usage', () => {
  const scenario = new MeasurementScenario();
  scenario.feed({ nativeStarted: { activation: 'test' } }, 1);
  const firstInference = { inputTokens: 20, cachedInputTokens: 0 };
  const event = { type: 'turn.completed', usage, firstInference };
  scenario.feed({ nativeEvent: { activation: 'test', kind: 'event', event } }, 2);
  const snapshot = scenario.projection.snapshot();
  assert.deepEqual(snapshot.cache, {
    firstInference: { input: 20, cached: 0, utilization: 0, measuredTurns: 1, missingTurns: 0 },
    overall: { input: 100, cached: 80, utilization: 0.8, measuredTurns: 1, missingTurns: 0 },
  });
  assert.deepEqual(snapshot.profiles[0]?.cache, snapshot.cache);
});

test('a model switch charges the confirmed transition once and exposes its first inference', () => {
  const scenario = new MeasurementScenario();
  scenario.feed(
    { nativeStarted: { activation: 'second', conversation: 'engineering', model: 'luna' } },
    0,
  );
  const event = (data: object) =>
    scenario.feed({ nativeEvent: { activation: 'second', event: data } }, 1);
  event({ type: 'thread.model', model: 'luna', previousModel: 'sol', ordinal: 2, threadId: 'T' });
  event({
    type: 'turn.completed',
    firstInference: { inputTokens: 20, cachedInputTokens: 10 },
    usage,
  });
  scenario.feed({ nativeFinished: { activation: 'second', durationMs: 12 } }, 12);
  const result = scenario.projection.snapshot();
  const [transition] = result.transitions;
  assert.equal(transition?.previousModel, 'sol');
  assert.equal(transition?.model, 'luna');
  assert.equal(transition?.conversation, 'engineering');
  assert.equal(transition?.durationMs, 12);
  assert.equal(transition?.cache.firstInference.utilization, 0.5);
  assert.equal(transition?.cache.overall.input, 100);
  assert.equal(result.usage.input_tokens.reported, 100);
});

function pricedTurn(
  scenario: MeasurementScenario,
  activation: string,
  model: string,
  output: number,
  tokens: Partial<typeof usage>,
) {
  const pricing = { basis: 'test schedule', model: 'a', input: 2, cachedInput: 1, output };
  const event = { type: 'turn.completed', usage: tokens };
  const failure = activation === 'one' ? 'retry' : undefined;
  scenario.feed({ nativeStarted: { activation, model, pricing } }, 100);
  scenario.feed({ nativeEvent: { activation, kind: 'event', event } }, 110);
  scenario.feed({ nativeFinished: { activation, durationMs: 10, failure } }, 111);
  return scenario.projection.snapshot();
}

test('CO-25: estimate complete priced work including corrections at each captured rate', () => {
  const s = new MeasurementScenario();
  assert.equal(pricedTurn(s, 'one', 'a', 4, usage).cost.estimate, 0.0002);
  const total = pricedTurn(s, 'two', 'a', 9, usage);
  assert.equal(total.profiles.length, 2);
  assert.equal(total.cost.estimate, 0.0005);
  assert.match(JSON.stringify(total.cost), /test schedule/);
  assert.equal(
    pricedTurn(s, 'three', 'a', 9, { input_tokens: 1, output_tokens: 0 }).cost.estimate,
    null,
  );
  assert.equal(pricedTurn(new MeasurementScenario(), 'other', 'b', 9, usage).cost.estimate, null);
});

test('original assignment time spans supplier insertion, restart and a Host change', () => {
  const scenario = new MeasurementScenario();
  const plan = (...ids: string[]) => ({ plan: { milestones: ids.map((id) => ({ id })) } });
  const advance = (completed: number) => ({ position: { completed } });
  scenario.feed({ hostRuntime: { image: 'a' } }, 0);
  scenario.feed(plan('shipping', 'invoicing'), 10);
  scenario.feed(plan('stock', 'shipping', 'invoicing'), 100);
  scenario.feed(advance(1), 300);
  scenario.feed({ outcome: { kind: 'blocked' } }, 400);
  scenario.feed({ hostRuntime: { image: 'b' } }, 600, 2);
  scenario.feed(advance(2), 800, 2);
  scenario.feed(advance(3), 900, 3, 2);
  const ledger = scenario.projection.snapshot(1000).assignments;
  assert.deepEqual(ledger?.original, ['shipping', 'invoicing']);
  assert.deepEqual(ledger?.inserted, ['stock']);
  assert.deepEqual(ledger?.accepted, ['stock', 'shipping']);
  assert.equal(ledger?.elapsedMs.shipping, 790);
  assert.equal(ledger?.elapsedMs.stock, 200);
  assert.equal(ledger?.elapsedMs.invoicing, 200);
  assert.equal(ledger?.runtimeChanges, 1);
});

test('CO-25 parallel acceptance tracks the actual dispatched lifetimes and charges delivery to the last finisher', () => {
  const s = new MeasurementScenario();
  const clock = (phase: string, node: string, at: number, extra: object = {}) =>
    s.feed({ milestoneTiming: { phase, node, at, ...extra } }, at);
  s.feed({ plan: { milestones: [{ id: 'invoice' }, { id: 'ledger' }] } }, 20);
  clock('dispatched', 'invoice', 70, { startedAt: 10, queuedMs: 50 });
  clock('dispatched', 'ledger', 140, { startedAt: 140, queuedMs: 120 });
  s.feed(
    {
      position: { completed: 0, accepted: ['ledger'] },
      milestoneTiming: { node: 'ledger', phase: 'accepted', at: 185, final: false },
    },
    185,
  );
  const interim = s.projection.snapshot(200).assignments;
  assert.deepEqual(interim?.accepted, ['ledger']);
  assert.deepEqual(interim?.elapsedMs, { invoice: 190, ledger: 45 });
  s.feed(
    {
      position: { completed: 2, accepted: ['invoice', 'ledger'] },
      milestoneTiming: { node: 'invoice', phase: 'accepted', at: 250, final: true },
    },
    250,
  );
  clock('delivered', 'invoice', 340);
  const final = s.projection.snapshot(455).assignments;
  assert.deepEqual(final?.elapsedMs, { invoice: 330, ledger: 45 });
});

test('restored journal charges old cumulative restarts and new turn increments exactly once', () => {
  const scenario = new MeasurementScenario();
  const turn = (activation: string, ordinal: number, tokenCount: number, delta = false) => {
    scenario.feed({ nativeStarted: { activation, model: 'luna' } }, 0);
    const event = (entry: object) =>
      scenario.feed({ nativeEvent: { activation, event: entry } }, 1);
    event({ type: 'thread.model', model: 'luna', threadId: 'repeat', ordinal });
    event({
      type: 'turn.completed',
      usage: { input_tokens: tokenCount },
      ...(delta && { usageBasis: 'turn' }),
    });
    scenario.feed({ nativeFinished: { activation, durationMs: 1 } }, 2);
  };
  turn('a', 1, 100);
  turn('b', 2, 70);
  turn('c', 1, 190);
  turn('d', 1, 300, true);
  assert.equal(scenario.projection.snapshot().usage.input_tokens.reported, 490);
});

test('CO-25 interruption recovers only the uncharged increment of the correct thread', () => {
  const scenario = new MeasurementScenario();
  sample(scenario, 'a', 'one', 200, 50);
  sample(scenario, 'b', 'two', 800, 10);
  sample(scenario, 'c', 'one', 220);
  sample(scenario, 'd', 'one', 235, 15);
  const { usage } = scenario.projection.snapshot();
  assert.equal(usage.input_tokens.reported, 95);
  assert.equal(usage.cached_input_tokens.reported, 20);
  assert.equal(usage.output_tokens.reported, 20);
  assert.equal(usage.reasoning_output_tokens.reported, 20);
});

function sample(
  scenario: MeasurementScenario,
  activation: string,
  threadId: string,
  total: number,
  completed?: number,
) {
  scenario.feed({ nativeStarted: { activation, model: 'luna' } }, 0);
  const send = (event: object) => scenario.feed({ nativeEvent: { activation, event } }, 1);
  send({ type: 'thread.model', threadId, model: 'luna', ordinal: 1 });
  for (const n of [total - 1, total])
    send({
      type: 'thread/tokenUsage/updated',
      threadId,
      total: {
        inputTokens: n,
        cachedInputTokens: n - 2,
        outputTokens: n,
        reasoningOutputTokens: n - 2,
      },
    });
  if (completed !== undefined)
    send({ type: 'turn.completed', usageBasis: 'turn', usage: { input_tokens: completed } });
  scenario.feed({ nativeFinished: { activation, durationMs: 1 } }, 2);
}
