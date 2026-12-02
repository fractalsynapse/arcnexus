import assert from 'node:assert/strict';
import test from 'node:test';
import { browserPage, project } from '../fixtures/plan-browser.js';
import { installRuns, lane, left, receipt, receiptRoutes, right } from '../fixtures/run-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('Run never stops a conflicting receipt instead of the displayed execution', async (t) => {
  const { application, page } = await browserPage(t);
  const { stopped } = await installRuns(page);
  const address = new URL('/run/execution/', application.url);
  address.search = new URLSearchParams({
    project: project.id,
    execution: 'left',
    receipt: right.id,
  }).toString();
  await page.goto(address.href);
  await page.getByRole('log', { name: 'Task events' }).getByText('Journal for left').waitFor();
  const stop = page.getByRole('button', { name: /^Stop (task|goal round)$/ });
  await stop.waitFor();
  const acknowledgement = page.waitForResponse('**/cancel');
  await stop.click();
  await acknowledgement;
  assert.equal(stopped(), left.id);
});

test('Run can stop an active child through its authoritative goal-round receipt', async (t) => {
  const { application, page } = await browserPage(t);
  const { stopped } = await installRuns(page);
  const round = receipt('76109a05-a99d-475f-807a-6204f208a036', 'round');
  await page.route('**/commands/executions/left', (route) => route.fulfill({ json: round }));
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );
  await page.getByRole('log', { name: 'Task events' }).getByText('Journal for left').waitFor();
  const stop = page.getByRole('button', { name: 'Stop goal round', exact: true });
  await stop.waitFor({ timeout: 5000 });
  const acknowledgement = page.waitForResponse('**/cancel');
  await stop.click();
  await acknowledgement;
  assert.equal(stopped(), round.id);
});

test('Run keeps an active goal visible after its guide is removed', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await page.route('**/commands/runs', (route) =>
    route.fulfill({ json: { entries: [{ ...lane(left), goalId: 'removed-goal' }] } }),
  );
  await page.goto(application.url + '/run/');
  const active = page.getByRole('region', { name: 'Active goals' });
  await active.getByRole('link', { name: 'removed-goal' }).click({ timeout: 5000 });
  await page.getByRole('log', { name: 'Task events' }).getByText('Journal for left').waitFor();
});

test('Run offers Retry at the end of the header for the displayed resumable receipt', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await receiptRoutes(page, {
    ...left,
    state: 'finished',
    retryable: true,
    outcome: { kind: 'blocked', reason: 'Staging checks need reconciliation' },
  });
  await page.route('**/retry', (route) =>
    route.fulfill({ json: { ...left, state: 'queued', execution: null, version: '2' } }),
  );
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );
  const controls = page.locator('.arc-page-context').getByRole('button', { name: /^Retry/ });
  await controls.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 1);
  assert.equal(await controls.textContent(), 'Retry');
  const response = page.waitForResponse('**/retry');
  await controls.click();
  const retried = (await response).request();
  assert.equal(retried.method(), 'POST');
  assert.equal(new URL(retried.url()).pathname.split('/').at(-2), left.id);
  assert.deepEqual(retried.postDataJSON(), { version: left.version });
});
