import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { serveApi } from '../../../api/src/serve.js';
import { browserPage, planData, plannerActivity, project } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('one project stream recovers a terminal browser feed and replays while the page is left alone', async (t) => {
  const fixture = await projectGateway(t);
  const { page, application } = await browserPage(t, new URL(fixture.url));
  page.on('console', (message) => t.diagnostic(message.text()));
  page.on('pageerror', (error) => t.diagnostic(error.message));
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

test('recover a failed journal replay while the shared project feed stays connected', async (t) => {
  const fixture = await projectGateway(t);
  const { page, application } = await browserPage(t, new URL(fixture.url));
  page.on('console', (message) => t.diagnostic(message.text()));
  page.on('pageerror', (error) => t.diagnostic(error.message));
  await page.goto(application.url);
  const log = page.getByRole('log', { name: 'Planning events' });
  await log.getByText('Retained opening', { exact: true }).waitFor();
  fixture.failReplay();
  await log.getByText('Recovered without touching the page', { exact: true }).waitFor();
  assert.equal(await log.getByText('Retained opening', { exact: true }).count(), 1);
  assert.equal(fixture.connections.filter((path) => path.endsWith('/live')).length, 1);
  assert(fixture.connections.some((path) => path.endsWith('/events')));
  assert.equal(
    await page.getByRole('status', { name: /Event log updates disconnected/ }).count(),
    0,
  );
});

async function projectGateway(t: TestContext) {
  const fixture = new ProjectFeedFixture();
  t.after(() =>
    t.diagnostic(
      JSON.stringify({
        connections: fixture.connections,
        cursors: fixture.cursors,
        requests: fixture.requests,
      }),
    ),
  );
  const api = await serveApi(fixture.respond);
  t.after(() => api.server.close());
  t.after(() => api.server.closeAllConnections());
  return Object.assign(fixture, { url: api.url });
}

/** Simulate independent project and journal transports over an actual gateway. */
class ProjectFeedFixture {
  readonly connections: string[] = [];
  readonly cursors: string[] = [];
  readonly requests: string[] = [];
  private first?: ReadableStreamDefaultController<Uint8Array>;
  private advanced = false;
  private rejectReplay = false;

  respond = async (request: Request) => {
    const url = new URL(request.url);
    this.requests.push(url.pathname + url.search);
    if (request.headers.get('accept') === 'text/event-stream') {
      this.connections.push(url.pathname);
      if (this.advanced && this.connections.length === 2 && url.pathname.endsWith('/live'))
        return new Response(null, { status: 406 });
      return liveFixture(
        url.pathname,
        (controller) => {
          this.first ??= controller;
        },
        this.advanced ? later : event,
      );
    }
    if (url.pathname.endsWith('/events') && this.rejectReplay) {
      this.rejectReplay = false;
      return new Response(null, { status: 503 });
    }
    return Response.json(data(url, this.advanced, this.cursors), {
      headers: { 'x-arcnexus-project-feed': 'true' },
    });
  };

  /** Fail one scoped read while the main project feed stays connected. */
  failReplay() {
    this.advanced = true;
    this.rejectReplay = true;
    this.first?.enqueue(new TextEncoder().encode('event: journal\ndata: null\n\n'));
  }

  /** Close the shared socket so the browser has to reconnect on its own. */
  interrupt() {
    this.advanced = true;
    this.first?.close();
  }
}

const execution = 'project-feed-example';
const event = {
  sequence: '1',
  timestamp: null,
  observation: { message: 'Retained opening', actor: plannerActivity },
};
const later = {
  ...event,
  sequence: '2',
  observation: { ...event.observation, message: 'Recovered without touching the page' },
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
  observation: typeof event,
) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const id = Buffer.from(
        JSON.stringify({ project: project.id, execution, sequence: observation.sequence }),
      ).toString('base64url');
      const frame = path.endsWith('/events')
        ? 'id: ' + id + '\nevent: observation\ndata: ' + JSON.stringify(observation) + '\n\n'
        : 'event: command\ndata: ' + JSON.stringify(command) + '\n\nevent: journal\ndata: null\n\n';
      controller.enqueue(new TextEncoder().encode(frame));
      ready(controller);
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
