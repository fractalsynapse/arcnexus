import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Page, Route } from 'playwright';
import {
  browserPage,
  otherProject,
  planData,
  project,
  responses,
  selectProject,
} from '../fixtures/plan-browser.js';
import type { Receipt } from '../../../../packages/commands/src/browser.js';
import { serveApi } from '../../../api/src/serve.js';
import { gatewayUnavailable } from '../../src/gateway-status.js';
import { liveFeed } from '../fixtures/live-feed.js';
import { chooseOption } from '../fixtures/browser-select.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('a selected run survives reload and returns from its captured file', async (t) => {
  const { application, page } = await browserPage(t);
  await scopedRuns(page);
  await page.goto(application.url);
  await chooseOption(page, 'Plan run', 'Run 1');
  assert.equal(new URL(page.url()).searchParams.get('execution'), 'first');
  await page.reload();
  await page.getByRole('log').getByText('Journal for first', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'fixture-goal', exact: true }).click();
  const capturedFile = page.url();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Plan' })
    .click();
  assert.equal(new URL(page.url()).searchParams.get('execution'), 'first');
  await page.getByRole('log').getByText('Journal for first', { exact: true }).waitFor();
  await page.goto(capturedFile);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('execution'), 'first');
});

test('a new command can wait without taking over the selected journal or its questions', async (t) => {
  const { application, page } = await browserPage(t);
  await scopedRuns(page);
  await page.route('**/commands', waitOnSecondRun);
  await page.goto(application.url);
  await chooseOption(page, 'Plan run', 'Run 1');
  const log = page.getByRole('log', { name: 'Planning events' });
  await log.getByText('Journal for first', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Stop Plan' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('execution'), 'first');
  assert.equal(await log.getByText('Journal for first', { exact: true }).count(), 1);
  assert.equal(await log.getByRole('button', { name: 'Question', exact: true }).count(), 0);
  assert.equal(await page.getByText('Awaiting answer', { exact: true }).count(), 0);
  await chooseOption(page, 'Plan run', 'Latest run');
  await log.getByText('Journal for second', { exact: true }).waitFor();
  await log.getByRole('button', { name: 'Question', exact: true }).waitFor();
});

function waitOnSecondRun(route: Route) {
  const submission = route.request().postDataJSON() as Pick<Receipt, 'id' | 'request'>;
  const receipt: Receipt = {
    ...submission,
    state: 'waiting',
    execution: 'second',
    revision: project.revision,
    gate: { id: 'question', question },
    outcome: null,
  };
  return route.fulfill({ json: receipt, status: 202 });
}

const question = 'What should happen next?';

async function scopedRuns(page: Page) {
  await responses(page);
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: command\ndata: {"canSubmit":true,"receipt":null}\n\n',
    }),
  );
  await page.route('**/plan-executions**', scopedJournal);
}

function scopedJournal(route: Route) {
  const path = new URL(route.request().url()).pathname.split('/').slice(5);
  const [execution, resource] = path;
  if (!execution) return route.fulfill({ json: { entries: ['second', 'first'].map(recorded) } });
  if (resource !== 'events') return route.fulfill({ json: {} });
  const frame = {
    sequence: '1',
    timestamp: null,
    observation: {
      nativeEvent: { event: { item: { type: 'agent_message', text: 'Journal for ' + execution } } },
      actor: { component: 'planner', activity: 'planning' },
    },
  };
  const clarification = { ...frame, sequence: '2', observation: { clarification: { question } } };
  return route.fulfill({
    contentType: 'text/event-stream',
    body: [frame, clarification]
      .map(
        (entry) =>
          'id: ' + entry.sequence + '\nevent: observation\ndata: ' + JSON.stringify(entry) + '\n\n',
      )
      .join(''),
  });
}

function recorded(execution: string) {
  return { execution, revision: project.revision, active: false, startedAt: null, updatedAt: null };
}

test('late Stop responses and stream frames cannot replace a newer receipt', async (t) => {
  const gateway = await delayedStopGateway(t);
  const { application, page } = await browserPage(t, new URL(gateway.url));
  await page.goto(application.url);
  await page.getByRole('button', { name: 'Stop Plan', exact: true }).click();
  await gateway.stopping;
  gateway.advance();
  const latest = page.getByRole('button', { name: 'Stop Architect', exact: true });
  await latest.waitFor();
  const response = page.waitForResponse('**/cancel');
  gateway.finishStop();
  assert.equal(await (await response).finished(), null);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  assert.equal(await latest.count(), 1);
  gateway.replayPrevious();
  await page.getByRole('status', { name: 'Command updates disconnected' }).waitFor();
  assert.equal(await latest.count(), 1);
});

async function delayedStopGateway(t: TestContext) {
  const previous = runningReceipt('76109a01-a99d-475f-807a-6204f208a036', 'task_plan');
  const next = runningReceipt('76109a02-a99d-475f-807a-6204f208a036', 'architecture_update');
  let stop!: () => void;
  let finish!: (receipt: Receipt) => void;
  const stopping = new Promise<void>((resolve) => {
    stop = resolve;
  });
  const result = new Promise<Receipt>((resolve) => {
    finish = resolve;
  });
  const stream = liveFeed(receiptFrame(previous));
  const api = await disposableGateway(t, async (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/commands/current')) return stream.response();
    if (path.endsWith('/cancel')) {
      assert.ok(path.endsWith('/' + previous.id + '/cancel'));
      stop();
      return Response.json(await result);
    }
    return Response.json(planData('/api' + path));
  });
  return {
    url: api.url,
    stopping,
    advance: () => stream.send(receiptFrame(next)),
    replayPrevious: () => replayAndMarkUnavailable(stream, previous),
    finishStop: () => finish({ ...previous, state: 'finished', outcome: { kind: 'cancelled' } }),
  };
}

async function disposableGateway(t: TestContext, request: Parameters<typeof serveApi>[0]) {
  const api = await serveApi(request);
  t.after(() => {
    api.server.closeAllConnections();
    api.server.close();
  });
  return api;
}

function replayAndMarkUnavailable(stream: ReturnType<typeof liveFeed>, receipt: Receipt) {
  stream.send(receiptFrame(receipt) + 'event: ' + gatewayUnavailable + '\ndata: fixture\n\n');
}

function receiptFrame(receipt: Receipt) {
  return 'event: command\ndata: ' + JSON.stringify({ canSubmit: true, receipt }) + '\n\n';
}

function runningReceipt(id: string, command: 'task_plan' | 'architecture_update'): Receipt {
  return {
    id,
    request: { command },
    revision: project.revision,
    state: 'running',
    execution: 'second',
    gate: null,
    outcome: null,
  };
}

test('choosing another project while a run link opens releases the pending link', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page, [project, otherProject]);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/projects/' + project.id, async (route) => {
    if (route.request().method() === 'GET') await pending;
    await route.fallback();
  });
  const path = '/plan/?project=' + project.id + '&execution=first';
  await page.goto(new URL(path, application.url).href);
  await selectProject(page, otherProject.id);
  release();
  await page.waitForURL((url) => !url.searchParams.has('execution'));
  await page.getByRole('combobox', { name: 'Plan run' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Plan run' }).innerText(), 'Latest run');
});
