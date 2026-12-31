import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { projectToolBindings, type AgentInspection } from '../../../architecture/src/index.js';
import {
  AppServerHarness,
  type AppServerNotification,
  type AppServerPort,
} from '../../src/app-server-harness.js';
import { correctionTurn, withResponseCorrections } from '../../src/correction-turns.js';
import type { HostTask } from '../../src/index.js';
import type { CodexObservation } from '../../src/codex-events.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

/** Deliver notifications to the subscribing invocation using the real App Server method names. */
class IsolatedTurns implements AppServerPort {
  private readonly listeners = new Map<string, (event: AppServerNotification) => void>();
  model: string | undefined = 'test-model';
  completeOnInterrupt = true;
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];

  /** Emulate the production protocol's assigned thread, turn and interrupt identities. */
  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ method, params });
    if (method === 'thread/start') {
      const [environment] = params.environments as { environmentId: string }[];
      return { thread: { id: environment?.environmentId }, model: this.model };
    }
    const threadId = String(params.threadId);
    if (method === 'turn/start') return { turn: { id: 'turn-' + threadId }, model: params.model };
    if (method === 'turn/interrupt' && this.completeOnInterrupt)
      this.finish(threadId, 'interrupted');
    return {};
  }

  /** Subscribe each turn to only its thread's fake notifications. */
  subscribe(thread: string, notify: (event: AppServerNotification) => void) {
    this.listeners.set(thread, notify);
    return () => this.listeners.delete(thread);
  }

  /** Send one observation to its bound subscriber. */
  publish(threadId: string, method: string, params: Record<string, unknown>) {
    this.listeners.get(threadId)?.({ method, params: { threadId, ...params } });
  }

  /** Make the exact turn terminal. */
  finish(threadId: string, status = 'completed') {
    this.publish(threadId, 'turn/completed', { turn: { id: 'turn-' + threadId, status } });
  }
}

const fixtureView: AgentInspection = {
  actor: 'steward',
  component: 'fixture',
  activity: 'test',
  placeholders: [],
  request: {
    input: 'Inspect the approved task',
    options: {
      workingDirectory: '/workspace',
      model: 'test-model',
      modelReasoningEffort: 'medium',
      webSearchMode: 'disabled',
      tools: projectToolBindings,
      outputSchema: { type: 'object' },
    },
  },
};

function start(
  context: TestContext,
  port: IsolatedTurns,
  environmentId: string,
  view: AgentInspection = fixtureView,
) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-app-server-events-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const log = join(directory, 'events.jsonl');
  const observed: CodexObservation[] = [];
  const reply = new AppServerHarness(port, environmentId).activate({
    executable: '/usr/bin/node',
    view,
    log,
    signal: controller.signal,
    tools: { url: 'http://127.0.0.1:1/unique', observe: (event) => observed.push(event) },
  });
  return { reply, observed, log, controller };
}

test('App Server activity retains streaming messages and tools, and selects the final answer', async (context) => {
  const port = new IsolatedTurns();
  const invocation = start(context, port, 'one');
  await new Promise(setImmediate);
  trace(port);

  assert.deepEqual(await invocation.reply, { ok: true });
  const transcript = readFileSync(invocation.log, 'utf8');
  assert.match(transcript, /"delta":"Working"/);
  assert.match(transcript, /"delta":"\\nnow"/);
  assert.match(transcript, /tool result/);
  assert.match(transcript, /"input_tokens":24/);
  assert.match(transcript, /"type":"mcp_tool_call"/);
  assert.equal(port.calls[0]?.params.approvalPolicy, 'never');
  const parameters = port.calls[0]?.params;
  assert.equal(
    (parameters?.config as { default_permissions: string }).default_permissions,
    parameters?.permissions,
  );
  assert.deepEqual(port.calls.find(({ method }) => method === 'turn/start')?.params.outputSchema, {
    type: 'object',
  });
});

test('App Server omits an absent output schema instead of sending an invalid schema', async (context) => {
  const port = new IsolatedTurns();
  const view: AgentInspection = {
    ...fixtureView,
    request: {
      ...fixtureView.request,
      options: { ...fixtureView.request.options, outputSchema: undefined },
    },
  };
  const invocation = start(context, port, 'one', view);
  await new Promise(setImmediate);
  trace(port);
  assert.deepEqual(await invocation.reply, { ok: true });
  const params = port.calls.find(({ method }) => method === 'turn/start')?.params;
  assert(!params || !Object.hasOwn(params, 'outputSchema'));
});

function trace(port: IsolatedTurns, inputTokens = 24) {
  const threadId = 'one';
  const turnId = 'turn-one';
  port.publish(threadId, 'item/agentMessage/delta', {
    turnId,
    itemId: 'message',
    delta: 'Working',
  });
  port.publish(threadId, 'item/agentMessage/delta', { turnId, itemId: 'message', delta: '\nnow' });
  toolCompleted(port, threadId, turnId);
  port.publish(threadId, 'thread/tokenUsage/updated', {
    turnId,
    tokenUsage: {
      total: { inputTokens, outputTokens: 8, cachedInputTokens: 9 },
      last: { inputTokens: 7, cachedInputTokens: 0 },
    },
  });
  port.publish(threadId, 'item/completed', {
    turnId,
    item: { id: 'answer', type: 'agentMessage', phase: 'final_answer', text: '{"ok":true}' },
  });
  port.publish(threadId, 'item/completed', {
    turnId,
    item: { id: 'comment', type: 'agentMessage', phase: 'commentary', text: 'Complete.' },
  });
  port.finish(threadId);
}

function toolCompleted(port: IsolatedTurns, threadId: string, turnId: string) {
  port.publish(threadId, 'item/completed', {
    turnId,
    item: {
      id: 'tool',
      type: 'mcpToolCall',
      tool: 'read',
      status: 'completed',
      arguments: { path: 'example' },
      result: { content: 'tool result' },
    },
  });
}

test('App Server cancellation interrupts only the bound turn', async (context) => {
  const port = new IsolatedTurns();
  const first = start(context, port, 'first');
  const second = start(context, port, 'second');
  await new Promise(setImmediate);
  first.controller.abort(new Error('first cancelled'));
  port.publish('second', 'item/completed', {
    turnId: 'turn-second',
    item: { id: 'answer', type: 'agentMessage', text: '{"stillRunning":true}' },
  });
  port.finish('second');
  await assert.rejects(first.reply, /first cancelled/);
  assert.deepEqual(await second.reply, { stillRunning: true });
  assert.deepEqual(
    port.calls.filter(({ method }) => method === 'turn/interrupt').map(({ params }) => params),
    [{ threadId: 'first', turnId: 'turn-first' }],
  );
});

test('a malformed observation keeps the activity bound until the interrupted turn is terminal', async (context) => {
  const port = new IsolatedTurns();
  port.completeOnInterrupt = false;
  const invocation = start(context, port, 'one');
  const rejection = assert.rejects(invocation.reply, /itemId/);
  await new Promise(setImmediate);
  port.publish('one', 'item/agentMessage/delta', { turnId: 'turn-one', wrong: 'malformed' });
  await new Promise(setImmediate);
  assert.equal(port.calls.filter(({ method }) => method === 'turn/interrupt').length, 1);
  assert.equal(
    port.calls.some(({ method }) => method === 'thread/unsubscribe'),
    false,
  );
  assert.match(readFileSync(invocation.log, 'utf8'), /malformed/);
  port.finish('one', 'interrupted');
  await rejection;
  assert.equal(
    port.calls.some(({ method }) => method === 'thread/unsubscribe'),
    true,
  );
});

test('a substituted or unreported App Server model releases the thread before inference', async (t) => {
  for (const model of ['another-model', undefined]) {
    const port = new IsolatedTurns();
    port.model = model;
    const activation = start(t, port, 'one');
    const rejected = assert.rejects(activation.reply, /App Server model mismatch/);
    await new Promise(setImmediate);
    assert.deepEqual(
      port.calls.map((call) => call.method),
      ['thread/start', 'thread/unsubscribe'],
    );
    await rejected;
    assert.deepEqual(activation.observed, [
      {
        kind: 'event',
        event: {
          type: 'thread.model',
          requested: 'test-model',
          model: model ?? null,
          threadId: 'one',
        },
      },
    ]);
  }
});

function managedTask(port: IsolatedTurns) {
  const harness = new AppServerHarness(port, 'one', '/tmp');
  return {
    config: { harness },
    capture: { source: { revision: 'base' }, project: {}, components: {} },
  } as unknown as HostTask;
}

const repair = {
  assignment: { responseRepair: 'Incorrect quote', previousResponse: 'large assessment' },
};

test('a citation correction retains the thread and relay and charges only the second turn', async (context) => {
  const port = new IsolatedTurns();
  const task = managedTask(port);
  const directory = mkdtempSync(join(tmpdir(), 'arc-correction-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  await withResponseCorrections(async () => {
    const first = await correctionTurn(task, fixtureView, {});
    await completeTurn(port, directory, first, 24);
    const next = await correctionTurn(task, fixtureView, repair);
    assert.equal(first.path, next.path);
    assert.deepEqual(JSON.parse(next.view.request.input), { responseRepair: 'Incorrect quote' });
    const transcript = await completeTurn(port, directory, next, 31);
    assert.match(transcript, /"firstInference":\{"inputTokens":7,"cachedInputTokens":0/);
    assert.match(transcript, /"input_tokens":7,"cached_input_tokens":0,"output_tokens":0/);
  });
  assert.deepEqual(
    port.calls.map(({ method }) => method),
    ['thread/start', 'turn/start', 'turn/start', 'thread/unsubscribe'],
  );
});

async function completeTurn(
  port: IsolatedTurns,
  directory: string,
  turn: Awaited<ReturnType<typeof correctionTurn>>,
  total: number,
) {
  const log = join(directory, String(total));
  assert.ok(turn.conversation);
  const response = turn.conversation.activate({
    executable: '/usr/bin/node',
    view: turn.view,
    log,
    signal: new AbortController().signal,
    tools: { url: 'http://127.0.0.1' + turn.path },
  });
  await new Promise(setImmediate);
  trace(port, total);
  assert.deepEqual(await response, { ok: true });
  return readFileSync(log, 'utf8');
}

test('a new activity, task, capture, or ordinary request needs full context', async () => {
  const task = managedTask(new IsolatedTurns());
  await withResponseCorrections(async () => {
    const first = await correctionTurn(task, fixtureView, {});
    const ordinary = await correctionTurn(task, fixtureView, {});
    assert.notEqual(first.path, ordinary.path);
    const reassigned = await correctionTurn(task, fixtureView, {
      assignment: { ...repair.assignment, answers: ['new decision'] },
    });
    assert.equal(reassigned.view.request, fixtureView.request);
    const changed = await correctionTurn(task, { ...fixtureView, activity: 'review' }, repair);
    assert.equal(changed.view.request, fixtureView.request);
    const other = await correctionTurn({ ...task } as HostTask, changed.view, repair);
    assert.notEqual(changed.path, other.path);
    const restored = await correctionTurn(task, fixtureView, repair);
    Object.assign(task, { capture: { ...task.capture } });
    assert.notEqual((await correctionTurn(task, fixtureView, repair)).path, restored.path);
  });
  assert.equal((await correctionTurn(task, fixtureView, repair)).conversation, undefined);
});

test('an assignment keeps a single conversation through a changed activity and closes at handoff', async (context) => {
  const { withStewardContribution } = await import('../../src/index.js');
  const port = new IsolatedTurns();
  const task = managedTask(port);
  const milestone = { id: 'unit', owner: fixtureView.component };
  const directory = mkdtempSync(join(tmpdir(), 'arc-contribution-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  await withStewardContribution(milestone, async () => {
    const testing = await correctionTurn(task, fixtureView, { milestone });
    await completeTurn(port, directory, testing, 24);
    const implementation = {
      ...fixtureView,
      activity: 'implementation',
      request: { ...fixtureView.request, input: 'Current implementation instructions' },
    };
    const next = await correctionTurn(task, implementation, { milestone });
    assert.ok(next.relay);
    assert.equal(next.path, testing.path);
    assert.equal(next.view.request.input, implementation.request.input);
    await completeTurn(port, directory, next, 31);
    const other = { ...fixtureView, component: 'supplier' };
    const supplier = await correctionTurn(task, other, { milestone });
    assert.notEqual(supplier.path, next.path);
    assert.ok(!supplier.relay);
  });
  assert.deepEqual(
    port.calls.map(({ method }) => method),
    ['thread/start', 'turn/start', 'turn/start', 'thread/unsubscribe'],
  );
});

test('named conversations park across a supplier and return for terminal read-only Reflection', async () => {
  const { withTaskConversations, withStewardContribution } = await import('../../src/index.js');
  const task = managedTask(new IsolatedTurns());
  const component = configureReflection(task);
  const milestone = { id: 'producer', owner: component };
  const view = { ...fixtureView, conversation: 'work' };
  const select = (conversation: string, assignment = milestone) =>
    withStewardContribution(assignment, () =>
      correctionTurn(task, { ...view, conversation }, { milestone: assignment }),
    );
  await withTaskConversations(async () => {
    const first = await select('work');
    const second = await select('research');
    const other = await select('work', { ...milestone, id: 'supplier' });
    assert.equal(new Set([first.path, second.path, other.path]).size, 3);
    assert.equal((await select('work')).path, first.path);
    assert.equal((await select('research')).path, second.path);
    const options = { ...view.request.options, model: 'luna' };
    const reflection = { ...view, activity: 'reflect', request: { ...view.request, options } };
    const input = {
      milestone,
      readOnly: true,
      assignment: { origin: { activity: view.activity } },
    };
    assert.equal((await correctionTurn(task, reflection, input)).path, first.path);
    const changed = await correctionTurn(task, view, { milestone, goal: 'changed' });
    assert.notEqual(changed.path, first.path);
  });
});

function configureReflection(task: HostTask) {
  const component = fixtureView.component;
  Object.assign(task.capture.components, {
    [component]: { activityFlow: { reflection: 'reflect' }, activities: {} },
  });
  return component;
}

test('a provider reroute invalidates the turn and preserves the native event', async (t) => {
  const port = new IsolatedTurns();
  const activation = start(t, port, 'one');
  const rejected = assert.rejects(activation.reply, /model mismatch during turn/);
  await new Promise(setImmediate);
  port.publish('one', 'model/rerouted', { turnId: 'turn-one', toModel: 'other' });
  await rejected;
  assert.match(readFileSync(activation.log, 'utf8'), /model\/rerouted/);
});

test('terminal provider policy refusal is distinct from an infrastructure error and is never replayed', async (t) => {
  for (const [message, name] of [
    [
      'Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.',
      'ProviderRefusal',
    ],
    ['Invalid prompt: unavailable input', 'Error'],
  ] as const) {
    const port = new IsolatedTurns();
    const invocation = start(t, port, 'reader');
    await new Promise(setImmediate);
    port.publish('reader', 'turn/completed', {
      turn: { id: 'turn-reader', status: 'failed', error: { message, codexErrorInfo: 'other' } },
    });
    await assert.rejects(invocation.reply, {
      name,
      message,
      ...(name === 'ProviderRefusal' ? { turn: 'turn-reader', activation: invocation.log } : {}),
    });
    assert.equal(port.calls.filter((c) => c.method === 'turn/start').length, 1);
    assert.match(readFileSync(invocation.log, 'utf8'), /turn-reader/);
  }
});

test('managed conversations must acquire project capacity before opening the native thread', async (t) => {
  const port = new IsolatedTurns();
  const directory = mkdtempSync(join(tmpdir(), 'agent-admission-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const harness = new AppServerHarness(port, 'one', directory, {
    run: async () => {
      throw Error('claim unavailable');
    },
  });
  const turn = {
    view: fixtureView,
    log: join(directory, 'request'),
    signal: AbortSignal.abort(),
    executable: 'codex',
    tools: { url: 'http://localhost' },
  };
  const conversation = harness.conversation();
  const pending = conversation.activate({ ...turn, signal: t.signal });
  assert.deepEqual(port.calls, [], 'binding cannot begin before admission');
  await assert.rejects(pending, /claim unavailable/);
  await conversation.close();
  assert.deepEqual(port.calls, []);
});

test('EX-45 the Host rejects a substitute before inference and records a hold', async (t) => {
  const port = new IsolatedTurns();
  const directory = mkdtempSync(join(tmpdir(), 'milestone-worker-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const harness = new AppServerHarness(port, 'substitute', directory, {
    run: async (signal, work) => work(signal),
  });
  const continuity = {
    key: 'd'.repeat(64),
    expected: 'pinned',
    bind: () => assert.fail('substitute was bound'),
  };
  port.model = 'wrong';
  await assert.rejects(
    harness.activate({
      view: fixtureView,
      log: join(directory, 'request'),
      signal: t.signal,
      executable: 'codex',
      tools: { url: 'http://localhost' },
      continuity,
    }),
    /Milestone conversation held/,
  );
  const sent = port.calls[0]?.params;
  assert.deepEqual(sent?.continuity, { key: continuity.key, expected: continuity.expected });
  assert.equal(sent?.ephemeral, false);
  assert(!port.calls.some((c) => c.method === 'turn/start'));
});

test('EX-26 restored thread charges only new provider usage, including cache and reasoning', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'native-counters-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const port = new IsolatedTurns();
  const harness = new AppServerHarness(port, 'one', directory, {
    run: async (signal, work) => work(signal),
  });
  const log = join(directory, 'events');
  const previous = { inputTokens: 17, cachedInputTokens: 9, outputTokens: 6 };
  const continuity = { key: 'f'.repeat(64), expected: 'one', previous, bind: () => {} };
  const reply = harness.activate({
    continuity,
    view: fixtureView,
    log,
    signal: t.signal,
    executable: 'codex',
    tools: { url: 'http://localhost' },
  });
  await new Promise(setImmediate);
  trace(port);
  await reply;
  const turn = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .find((e) => e.type === 'turn.completed');
  assert.deepEqual(turn.usage, { input_tokens: 7, cached_input_tokens: 0, output_tokens: 2 });
  assert.equal(turn.firstInference.inputTokens, 7);
});

test('a Director revision retains the initial strategy thread inside one task only', async () => {
  const { withTaskConversations } = await import('../../src/index.js');
  const task = managedTask(new IsolatedTurns());
  configureReflection(task);
  const view = { ...fixtureView, actor: 'director' as const, conversation: 'strategy' };
  const plan = (milestone: string) => correctionTurn(task, view, { milestone, goal: 'deliver' });
  const original = await withTaskConversations(async () => {
    const first = await plan('Initial planning');
    assert.ok(first.path);
    assert.equal((await plan('Pending plan revision')).path, first.path);
    return first.path;
  });
  assert.notEqual((await withTaskConversations(() => plan('Initial planning'))).path, original);
});
