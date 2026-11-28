import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { serveApi } from '../../../api/src/serve.js';
import { browserPage, planData, project } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('one project stream recovers a terminal browser feed and replays while the page is left alone', async (t) => {
  const fixture = await projectGateway(t);
  const { page, application } = await browserPage(t, new URL(fixture.url));
  await page.goto(application.url);
  const log = page.getByRole('log', { name: 'Planning events' });
  await log.getByText('Retained opening', { exact: true }).waitFor();
  const feed = '/projects/' + project.id + '/live';
  assert.deepEqual(fixture.connections, [feed]);
  fixture.interrupt();
  await log.getByText('Recovered without touching the page', { exact: true }).waitFor();
  assert.equal(await log.getByText('Retained opening', { exact: true }).count(), 1);
  assert.deepEqual(fixture.connections, [feed, feed, feed]);
  assert.ok(fixture.cursors.includes('1'));
  assert.equal(await page.getByRole('status', { name: /updates disconnected/ }).count(), 0);
});

async function projectGateway(t: TestContext) {
  const connections: string[] = [];
  const cursors: string[] = [];
  let first: ReadableStreamDefaultController<Uint8Array> | undefined;
  let interrupted = false;
  const api = await serveApi(async (request) => {
    const url = new URL(request.url);
    if (request.headers.get('accept') === 'text/event-stream') {
      connections.push(url.pathname);
      if (interrupted && connections.length === 2) return new Response(null, { status: 406 });
      return liveFixture(url.pathname, (controller) => {
        first ??= controller;
      });
    }
    return Response.json(data(url, interrupted, cursors), {
      headers: { 'x-arcnexus-project-feed': 'true' },
    });
  });
  t.after(() => api.server.close());
  t.after(() => api.server.closeAllConnections());
  return {
    url: api.url,
    connections,
    cursors,
    interrupt() {
      interrupted = true;
      first?.close();
    },
  };
}

const execution = 'project-feed-example';
const event = { sequence: '1', timestamp: null, observation: { message: 'Retained opening' } };
const later = {
  ...event,
  sequence: '2',
  observation: { message: 'Recovered without touching the page' },
};
const command = { canSubmit: true, receipt: null };

function data(url: URL, interrupted: boolean, cursors: string[]) {
  const path = url.pathname;
  if (path.endsWith('/plan-executions'))
    return { entries: [{ execution, revision: project.revision }] };
  if (path.endsWith('/events')) {
    const cursor = url.searchParams.get('after');
    const after =
      cursor &&
      (JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { sequence: string }).sequence;
    if (after) cursors.push(after);
    const frames = interrupted ? [event, later] : [event];
    const events = after ? frames.filter((frame) => frame.sequence > after) : frames;
    return {
      events,
      through: { project: project.id, execution, sequence: frames.at(-1)!.sequence },
    };
  }
  return planData('/api' + path);
}

function liveFixture(
  path: string,
  ready: (controller: ReadableStreamDefaultController<Uint8Array>) => void,
) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const frame = path.endsWith('/events')
        ? 'id: 1\nevent: observation\ndata: ' + JSON.stringify(event) + '\n\n'
        : 'event: command\ndata: ' + JSON.stringify(command) + '\n\nevent: journal\ndata: null\n\n';
      controller.enqueue(new TextEncoder().encode(frame));
      ready(controller);
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
