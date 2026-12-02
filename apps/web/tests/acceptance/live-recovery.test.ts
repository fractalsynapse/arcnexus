import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Page } from 'playwright';
import { serveApi } from '../../../api/src/serve.js';
import { browserPage, planData, project } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;
const execution = 'reconnecting-plan';
const original = 'Before the outage · café 🛠';
const receipt = {
  id: '38882637-979e-4702-a8c7-186d1aa066e8',
  request: { command: 'task_plan' },
  revision: project.revision,
  execution,
  outcome: null,
};

test('live panels keep their data during a gateway outage and reconnect without a click', async (t) => {
  const fixture = await liveGateway(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await page.goto(application.url);
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  const log = page.getByRole('log', { name: 'Planning events' });
  const metrics = page.getByRole('region', { name: 'Planner metrics' });
  const opening = log.getByText(original, { exact: true });
  await opening.waitFor();
  await metrics.getByText('1.0K / 0.0K', { exact: true }).waitFor();
  await log.getByText('1 verification result', { exact: true }).click();
  await log.getByText('Passed', { exact: true }).waitFor();
  fixture.interrupt();
  await fixture.refused;
  await verifyOfflineReadouts(page);
  assert.equal(await opening.count(), 1);
  assert.equal(await metrics.getByText('1.0K / 0.0K', { exact: true }).count(), 1);
  fixture.restore();
  await log.getByText('After the outage', { exact: true }).waitFor();
  await metrics.getByText('2.0K / 0.0K', { exact: true }).waitFor();
  await log.getByText('Human question', { exact: true }).click();
  await log.getByRole('button', { name: 'Question', exact: true }).waitFor();
  await page
    .getByRole('status', { name: /updates disconnected/ })
    .first()
    .waitFor({ state: 'hidden' });
  assert.equal(await opening.count(), 1);
  assert.ok(fixture.cursors.every((cursor) => cursor === 'cursor-2'));
  assert.ok(fixture.cursors.length);
});

async function verifyOfflineReadouts(page: Page) {
  for (const name of ['Command', 'Live run', 'Event log'])
    await page.getByRole('status', { name: name + ' updates disconnected' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Plan run' }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /Reconnect/ }).count(), 0);
}

async function liveGateway(t: TestContext) {
  const lifecycle = { value: 'initial' as 'initial' | 'offline' | 'restored' };
  const feed = recoveringFeed();
  const api = await serveApi(async (request) => {
    const path = new URL(request.url).pathname;
    if (request.headers.get('accept') === 'text/event-stream')
      return feed.respond(path, request, lifecycle.value);
    if (lifecycle.value === 'offline') return new Response(null, { status: 503 });
    return Response.json(recoveryData(path, lifecycle.value === 'restored'));
  });
  t.after(() => {
    api.server.closeAllConnections();
    api.server.close();
  });
  return {
    url: api.url,
    cursors: feed.cursors,
    refused: feed.refused,
    interrupt() {
      lifecycle.value = 'offline';
      feed.interrupt();
    },
    restore: () => {
      lifecycle.value = 'restored';
    },
  };
}

function recoveringFeed() {
  const streams = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
  const cursors: string[] = [];
  const interrupted = new Set(['/plan-executions', '/commands/current', '/events']);
  let rejectStream!: () => void;
  const refused = new Promise<void>((resolve) => {
    rejectStream = resolve;
  });
  return {
    cursors,
    refused,
    interrupt: () => interruptFeeds(streams),
    respond(path: string, request: Request, state: string) {
      const cursor = request.headers.get('last-event-id');
      if (cursor) cursors.push(cursor);
      if (state === 'offline') {
        for (const suffix of interrupted) if (path.endsWith(suffix)) interrupted.delete(suffix);
        if (!interrupted.size) rejectStream();
        return new Response(null, { status: 503 });
      }
      return recoveryStream(streams, path, state === 'restored');
    },
  };
}

function interruptFeeds(streams: Map<string, ReadableStreamDefaultController<Uint8Array>>) {
  for (const [path, stream] of streams) {
    if (path.endsWith('/plan-executions')) {
      stream.enqueue(new TextEncoder().encode(frame('plan-change', null)));
      stream.close();
    } else stream.error(new Error('Fixture gateway lost its stream'));
  }
  streams.clear();
}

function recoveryStream(
  streams: Map<string, ReadableStreamDefaultController<Uint8Array>>,
  path: string,
  restored: boolean,
) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        streams.set(path, controller);
        controller.enqueue(new TextEncoder().encode(recoveryFrame(path, restored)));
      },
      cancel() {
        streams.delete(path);
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

function recoveryFrame(path: string, restored: boolean) {
  if (path.endsWith('/current'))
    return frame('command', {
      canSubmit: true,
      receipt: {
        ...receipt,
        state: restored ? 'waiting' : 'running',
        gate: restored ? { id: 'ready', question: 'Ready for review?' } : null,
      },
    });
  if (path.endsWith('/events'))
    return restored
      ? observation('3', { message: 'After the outage' }) +
          observation('4', { clarification: { question: 'Ready for review?' } })
      : observation('1', { message: original }) +
          observation('2', { check: { id: 'repository-tests', status: 0 } });
  return frame('plan-change', null);
}

function observation(sequence: string, observation: object) {
  return (
    'id: cursor-' +
    sequence +
    '\n' +
    frame('observation', { sequence, timestamp: null, observation })
  );
}

function recoveryData(path: string, restored: boolean) {
  if (path.endsWith('/plan-executions'))
    return { entries: [{ execution, revision: project.revision, active: !restored }] };
  if (path.endsWith('/metrics'))
    return {
      usage: { input_tokens: { reported: restored ? 2000 : 1000 }, output_tokens: { reported: 0 } },
    };
  return planData('/api' + path);
}

function frame(kind: string, data: unknown) {
  return 'event: ' + kind + '\ndata: ' + JSON.stringify(data) + '\n\n';
}
