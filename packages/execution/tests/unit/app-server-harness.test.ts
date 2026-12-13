import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AgentInspection } from '../../../architecture/src/index.js';
import {
  AppServerHarness,
  type AppServerNotification,
  type AppServerPort,
} from '../../src/app-server-harness.js';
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
    if (method === 'turn/start') return { turn: { id: 'turn-' + threadId } };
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
      tools: [],
      outputSchema: { type: 'object' },
    },
  },
};

function start(context: TestContext, port: IsolatedTurns, environmentId: string) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-app-server-events-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const log = join(directory, 'events.jsonl');
  const observed: CodexObservation[] = [];
  const reply = new AppServerHarness(port, environmentId).activate({
    executable: '/usr/bin/node',
    view: fixtureView,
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

function trace(port: IsolatedTurns) {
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
    tokenUsage: { total: { inputTokens: 24, outputTokens: 8, cachedInputTokens: 9 } },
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
