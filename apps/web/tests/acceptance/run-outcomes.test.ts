import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Page } from 'playwright';
import { serveApi } from '../../../api/src/serve.js';
import { browserPage, planData, project, responses } from '../fixtures/plan-browser.js';
import { preferenceRoutes } from '../fixtures/preferences.js';
import { liveFeed } from '../fixtures/live-feed.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

for (const [phase, actor] of [
  ['architect', 'Architect'],
  ['plan', 'Planner'],
] as const) {
  test(`${actor} Outcome rolls up activities while keeping returning stewards in order`, async (t) => {
    const { application, page } = await browserPage(t, undefined, {
      viewport: { width: 390, height: 850 },
    });
    const requests = await outcomeResponses(page, phase);
    await page.goto(new URL(`/${phase}/`, application.url).href);
    const outcome = page.getByRole('region', { name: actor + ' outcome' });
    await outcome.getByRole('list', { name: 'Verification evidence' }).waitFor();
    const group = outcome.getByRole('region', { name: 'Agent outcomes' });
    await verifyRollup(group);
    assert.deepEqual(requests, []);
    await group.getByRole('button', { name: /Response 3.*Execution.*Testing/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Final model response' });
    await verifyOutcomeDialog(dialog);
    assert.deepEqual(requests, ['3']);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(
      await group
        .getByRole('button', { name: /Response 3.*Execution.*Testing/ })
        .evaluate((element) => element === element.ownerDocument.activeElement),
      true,
    );
  });
}

async function verifyOutcomeDialog(dialog: ReturnType<Page['getByRole']>) {
  await dialog.getByText('Ownership checks passed.', { exact: true }).waitFor();
  assert.equal(await dialog.getByRole('tab', { name: 'Candidate', exact: true }).count(), 0);
  await dialog.getByRole('tab', { name: 'Checks', exact: true }).click();
  await dialog.locator('.arc-outcome-card').getByText('owner-tests', { exact: true }).waitFor();
  await dialog.getByRole('tab', { name: 'Milestones', exact: true }).click();
  await dialog
    .locator('.arc-outcome-card')
    .getByRole('heading', { name: 'Ownership Audit', exact: true })
    .waitFor();
  await dialog.getByRole('heading', { name: 'Acceptance criteria', exact: true }).waitFor();
  await dialog.getByRole('tab', { name: 'Assignments', exact: true }).click();
  await dialog.getByRole('heading', { name: 'Assigned files', exact: true }).waitFor();
  await dialog.getByRole('tab', { name: 'Consequences', exact: true }).click();
  await dialog.locator('.arc-outcome-card').getByText('Keep the ownership boundary.').waitFor();
  await dialog.getByRole('tab', { name: 'JSON', exact: true }).click();
  await dialog.getByText('"candidate"', { exact: true }).waitFor();
}

async function verifyRollup(group: ReturnType<Page['getByRole']>) {
  const testing = group.getByRole('button', { name: 'Testing, 2 responses' });
  await testing.waitFor();
  const handoffs = group.getByRole('list').first().locator(':scope > li');
  assert.deepEqual(await handoffs.locator('.arc-run-actor').allTextContents(), [
    'Execution',
    'Reviewer',
    'Execution',
  ]);
  const circles = group.getByRole('button', { name: /^Response \d/ });
  assert.equal(await circles.count(), 0);
  await group.getByRole('button', { name: 'Assessment, 1 response' }).click();
  assert.deepEqual(await circles.allTextContents(), ['2']);
  const implementation = group.getByRole('button', { name: 'Implementation, 1 response' }).last();
  assert.notEqual(
    await testing.getAttribute('aria-controls'),
    await implementation.getAttribute('aria-controls'),
  );
  await testing.press('Enter');
  assert.deepEqual(await circles.allTextContents(), ['3', '5']);
  assert.equal(await circles.first().locator('svg').count(), 1);
}

async function outcomeResponses(page: Page, phase: string) {
  const execution = phase + '-run';
  await responses(page);
  await page.route(`**/${phase}-executions`, (route) =>
    route.fulfill({
      json: {
        entries: [{ execution, revision: project.revision, active: false }],
      },
    }),
  );
  await page.route(`**/${execution}/outcome`, (route) =>
    route.fulfill({
      json: {
        outcome: { kind: 'merged' },
        changedPaths: ['src/sample.py', 'notes.custom-format'],
        agentResponses: [
          resultFixture('1', 'execution', 'implementation'),
          resultFixture('2', 'reviewer', 'assessment'),
          resultFixture('3', 'execution', 'testing'),
          resultFixture('4', 'execution', 'implementation'),
          resultFixture('5', 'execution', 'testing'),
        ],
      },
    }),
  );
  return responseReads(page, execution);
}

async function responseReads(page: Page, execution: string) {
  const requests: string[] = [];
  await page.route(`**/${execution}/agent-response?*`, (route) => {
    requests.push(new URL(route.request().url()).searchParams.get('sequence') ?? '');
    return route.fulfill({
      json: {
        message: JSON.stringify({ kind: 'completed', candidate: 'internal-identity' }),
        result: {
          summary: '**Ownership checks passed.**',
          checks: [{ check: 'owner-tests', result: 'Passed' }],
          filesChanged: ['src/sample.py'],
          assignments: [
            { steward: 'execution', purpose: 'Verify ownership.', files: ['src/sample.py'] },
          ],
          consequences: ['Keep the ownership boundary.'],
          milestones: [
            {
              title: 'ownership audit',
              steward: 'execution',
              criteria: ['All paths owned.'],
              activities: ['testing'],
            },
          ],
        },
      },
    });
  });
  return requests;
}

test('the outcome file tree opens a read-only diff and restores the previous file selection', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 850 },
  });
  await outcomeResponses(page, 'architect');
  await fixtureFileReader(page);
  await page.goto(new URL('/architect/', application.url).href);
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  await outcome.getByRole('button', { name: '2 files changed', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Changed files', exact: true });
  await files.getByRole('button', { name: /^src/ }).click();
  const file = files.getByRole('button', { name: 'Read src/sample.py', exact: true });
  await file.click();
  await verifyReadOnlyFile(page);
  assert.equal(await file.evaluate((element) => document.activeElement === element), true);
  assert.equal(await files.getByRole('link', { name: /^Open file page/ }).count(), 0);
  await files.getByRole('button', { name: 'Read notes.custom-format', exact: true }).click();
  const reader = page.getByRole('dialog', { name: 'notes.custom-format', exact: true });
  const literal = reader.locator('pre code').getByText('<script>literal</script>', { exact: true });
  await literal.waitFor();
  assert.equal(await reader.getByRole('tab', { name: 'Diff' }).count(), 0);
  assert.equal(new URL(page.url()).pathname, '/architect/');
});

async function fixtureFileReader(page: Page) {
  await page.route('**/architect-run/file?*', (route) => {
    const path = new URL(route.request().url()).searchParams.get('file');
    const content =
      path === 'src/sample.py' ? 'def check():\n    return True\n' : '<script>literal</script>';
    const diff =
      path === 'src/sample.py'
        ? { before: 'def check():\n    return False\n', after: content }
        : undefined;
    return route.fulfill({ json: { path, content, diff } });
  });
}

async function verifyReadOnlyFile(page: Page) {
  const reader = page.getByRole('dialog', { name: 'src/sample.py', exact: true });
  await reader.locator('.hljs-keyword').getByText('def', { exact: true }).waitFor();
  await reader.getByRole('tab', { name: 'Diff', exact: true }).click();
  const changes = reader.getByLabel('Changes for src/sample.py');
  await changes
    .locator('[data-change]')
    .getByText(/return False/)
    .waitFor();
  await changes
    .locator('[data-change]')
    .getByText(/return True/)
    .waitFor();
  await reader.getByRole('button', { name: 'Expand dialog' }).click();
  assert.equal(await reader.getAttribute('data-fullscreen'), 'true');
  assert.equal(await reader.locator('textarea,[contenteditable]').count(), 0);
  await reader.getByRole('button', { name: 'Close', exact: true }).click();
}

function resultFixture(sequence: string, component: string, activity: string) {
  return {
    sequence,
    timestamp: null,
    actor: { component, activity },
  };
}

test('a late response leaves the open activity and dialog attached to the original result', async (t) => {
  const fixture = await liveResponses(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  const requests = await responseReads(page, fixture.execution);
  await page.goto(new URL('/architect/', application.url).href);
  const group = page.getByRole('region', { name: 'Agent outcomes' });
  await group.getByRole('button', { name: 'Testing, 1 response', exact: true }).click();
  await group.getByRole('button', { name: /^Response 1.*Testing/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Final model response' });
  const message = dialog.getByText('Ownership checks passed.', { exact: true });
  await message.waitFor();
  fixture.receiveEarlierResponse();
  const testing = group.getByRole('button', { name: 'Testing, 2 responses', exact: true });
  await testing.waitFor();
  assert.equal(await testing.getAttribute('aria-expanded'), 'true');
  assert.equal(await message.isVisible(), true);
  assert.deepEqual(requests, ['5']);
});

async function liveResponses(t: TestContext) {
  const execution = 'architect-live';
  const notice = 'event: architect-change\ndata: null\n\n';
  const pipe = liveFeed(notice);
  const results = [resultFixture('5', 'execution', 'testing')];
  const api = await serveApi(async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith('/architect-executions'))
      return request.headers.get('accept') === 'text/event-stream'
        ? pipe.response()
        : Response.json({ entries: [{ execution, revision: project.revision, active: true }] });
    if (pathname.endsWith('/outcome'))
      return Response.json({ outcome: null, active: true, agentResponses: results });
    return Response.json(planData('/api' + pathname));
  });
  t.after(() => {
    api.server.closeAllConnections();
    api.server.close();
  });
  return {
    url: api.url,
    execution,
    receiveEarlierResponse() {
      results.unshift(resultFixture('4', 'execution', 'testing'));
      pipe.send(notice);
    },
  };
}
