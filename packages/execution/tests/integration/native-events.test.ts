import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Agent } from '../../../agent/src/index.js';
import type { JournalEvent } from '../../../coordination/src/index.js';
import { RoundConsumptionFixture } from '../fixtures/round-consumption.js';
import type { HostTask } from '../../src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

/** Exercise production activation and persistence with a controlled executable provider. */
class NativeScenario {
  readonly events: JournalEvent[] = [];
  readonly input = 'Complete selected activity context café 🛠';
  finished = false;

  /** Own an isolated task and a generated provider executable, never a live model substitution. */
  constructor(
    readonly task: HostTask,
    private readonly agent: Agent,
  ) {
    const root = join(task.capture.source.root, '.git');
    const executable = join(root, 'provider.mjs');
    const fixture = readFileSync(
      fileURLToPath(new URL('../fixtures/provider-events.js', import.meta.url)),
      'utf8',
    );
    writeFileSync(executable, fixture.replace(/^#![^\n]*/, `#!${process.execPath}`), {
      mode: 0o700,
    });
    Object.assign(this.task.config, { executable });
    this.task.listen((event) => {
      assert.equal(this.finished, false);
      this.events.push(event);
    });
  }

  /** Run the exact native Codex/MCP boundary and capture its actual controlled events. */
  async run() {
    const result = await this.task.activate(
      this.agent,
      { component: 'work', activity: 'implementation' },
      {
        milestone: { id: 'native' },
        acceptance: [{ id: 'evidence', description: 'Retain native events' }],
        assignment: { instructions: this.input },
      },
      new AbortController().signal,
    );
    this.finished = true;
    return result;
  }

  /** Check complete durable payloads, profile attribution and separate provider streams. */
  assertObservations() {
    const records = this.events.map(({ observation }) => observation) as Record<string, any>[];
    const start = records.find(({ nativeStarted }) => nativeStarted)?.nativeStarted;
    assert(start, 'activation must record its exact request before invoking the provider');
    assert.equal(start.profile, 'work');
    const input = JSON.parse(readFileSync(start.request, 'utf8')).input;
    assert(input.includes(this.input));
    const events = records.flatMap(({ nativeEvent }) => (nativeEvent ? [nativeEvent] : []));
    const details = this.events.flatMap(({ detail }) => (detail ? [detail as any] : []));
    assert(details.some(({ event }) => event?.type === 'vendor.future' && event.request === input));
    assert(
      events.some(
        ({ event }) => event?.type === 'item.completed' && event.item.type === 'mcp_tool_call',
      ),
    );
    assertMessages(events);
    assert(events.some(({ event }) => event?.usage?.cached_input_tokens === 80));
    const end = records.find(({ nativeFinished }) => nativeFinished)?.nativeFinished;
    assert(end && end.durationMs >= 0);
    assert.match(readFileSync(end.stderr, 'utf8'), /provider diagnostic café 🛠/);
    const timeline = this.task.readFile(this.task.timeline!).text;
    assert.match(timeline, /nativeStarted/);
    assert.match(timeline, /nativeFinished/);
    assert(
      !JSON.stringify(this.task.observations()).includes(input),
      'bulk provider content stays in complete files rather than being reloaded with task state',
    );
    for (const line of readFileSync(start.activation, 'utf8').trim().split('\n')) JSON.parse(line);
  }
}

function assertMessages(events: Array<{ event?: { item?: { text?: unknown } } }>) {
  const messages = events.map(({ event }) => event?.item?.text);
  assert(messages.includes('Opening café 🛠\nChecking the project'));
  assert(messages.includes('{"kind":"completed"}'));
}

test('EX-26: production activation streams and retains requests, unknown events, tools and usage', async (t) => {
  const { task, agent } = await new RoundConsumptionFixture(t).nativeSession(t);
  const scenario = new NativeScenario(task, agent);
  await scenario.run();
  scenario.assertObservations();
});

test('EX-26: existing provider transport callbacks retain the calling activation trace', async (t) => {
  const { task, agent } = await new RoundConsumptionFixture(t).nativeSession(t);
  const trace = new AsyncLocalStorage<string>();
  const transport = new AsyncResource('existing-provider');
  t.after(() => {
    transport.emitDestroy();
  });
  const scenario = new NativeScenario(task, agent);
  const seen: (string | undefined)[] = [];
  task.listen(({ observation }) => {
    if (observation && typeof observation === 'object' && 'nativeEvent' in observation)
      seen.push(trace.getStore());
  });
  task.config.harness = {
    activate: async ({ tools, log }) => {
      writeFileSync(log, '');
      writeFileSync(tools.stderr!, '');
      transport.runInAsyncScope(() => tools.observe?.({ kind: 'stderr', text: 'diagnostic' }));
      return { kind: 'completed' };
    },
  };
  await trace.run('current', () => scenario.run());
  assert(seen.length);
  assert.deepEqual([...new Set(seen)], ['current']);
});
