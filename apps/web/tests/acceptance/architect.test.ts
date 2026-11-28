import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';
import { chooseOption } from '../fixtures/browser-select.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('Architect reads its own run, metrics and captured context through the shared workspace', async (t) => {
  const { application, page } = await browserPage(t);
  const requests = await responses(page);
  await architectResponses(page, requests);
  await page.goto(new URL('/architect/', application.url).href);
  await page.getByRole('heading', { name: 'Architect', exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Architect run' }).waitFor();
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  await outcome.getByText('No architecture changes proposed', { exact: true }).waitFor();
  assert.equal(
    await outcome.getByText('Keep the accepted architecture.', { exact: true }).count(),
    0,
  );
  assert.equal(await outcome.getByRole('tab', { name: 'Evidence', exact: true }).count(), 0);
  await page.getByText('2.4K / 0.3K', { exact: true }).waitFor();
  assert.ok(!requests.some((path) => path.endsWith('/context')));
  await page.getByRole('tab', { name: 'Context', exact: true }).click();
  await page.getByText('Captured model request', { exact: true }).waitFor();
  await page.getByText('architecture / updating', { exact: true }).waitFor();
  assert.ok(!requests.some((path) => path.includes('/plan-executions')));
  await verifyArchitectSelection(page);
});

test('Architect resumes a selected failed delivery using only the execution identity', async (t) => {
  const { application, page } = await browserPage(t);
  await architectResponses(page, await responses(page));
  const admissions = await resumableArchitecture(page);
  await page.goto(new URL('/architect/', application.url).href);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  assert.equal(admissions.length, 1);
  assert.deepEqual(Object.keys(admissions[0] as object), ['id']);
});

test('Architect outcomes render Markdown and link inline Git revisions', async (t) => {
  const { application, page } = await browserPage(t);
  await architectResponses(page, await responses(page));
  await page.route('**/architect-run/outcome', (route) =>
    route.fulfill({
      json: {
        outcome: {
          kind: 'blocked',
          reason: `**Fixture repaired.**\n\n- Commit \`${project.revision}\``,
        },
      },
    }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  await outcome.locator('strong').getByText('Fixture repaired.', { exact: true }).waitFor();
  const revision = outcome.getByRole('listitem').getByRole('link', {
    name: project.revision.slice(0, 8),
    exact: true,
  });
  assert.equal(
    await revision.getAttribute('href'),
    project.remote.replace(/\.git$/, '') + '/commit/' + project.revision,
  );
  assert.ok(!(await outcome.innerText()).includes(project.revision));
});

test('Architect messages link shortened revisions and preserve readable paths', async (t) => {
  const { application, page } = await browserPage(t);
  await architectResponses(page, await responses(page));
  const sha = project.revision;
  const href = project.remote.replace(/\.git$/, '') + '/commit/' + sha;
  const message =
    'Checked the captured revision ' +
    sha +
    ' against ' +
    sha +
    ':docs/guide.md and commit abc12345. See ' +
    href;
  const frame = JSON.stringify({ sequence: '1', timestamp: null, observation: { message } });
  await page.route('**/architect-run/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'id: opening\nevent: observation\ndata: ' + frame + '\n\n',
    }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  const log = page.getByRole('log', { name: 'Architecture events' });
  await verifyMessageReferences(log, sha, href);
  await page.getByRole('tab', { name: 'Full log', exact: true }).click();
  await verifyMessageReferences(log, sha, href);
});

async function verifyMessageReferences(
  log: import('playwright').Locator,
  sha: string,
  href: string,
) {
  await log.getByText(/Checked the captured revision/).waitFor();
  const text = await log.innerText();
  assert.ok(!text.includes(sha));
  const short = sha.slice(0, 8);
  assert.ok(text.includes(`against ${short}:docs/guide.md and commit abc12345`));
  const links = log.getByRole('link', { name: short, exact: true });
  assert.deepEqual(
    await links.evaluateAll((elements) => elements.map((element) => element.getAttribute('href'))),
    [href, href, href],
  );
}

const failedArchitectRun = {
  execution: 'architect-run',
  outcome: { kind: 'failed', reason: 'Delivery stopped' },
};

async function resumableArchitecture(page: Page) {
  await page.route('**/architect-run/outcome', (route) =>
    route.fulfill({ json: failedArchitectRun }),
  );
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: command\ndata: {"canSubmit":true,"receipt":null}\n\n',
    }),
  );
  const admissions: unknown[] = [];
  await page.route('**/commands/architect/architect-run/resume', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true } });
    const { id } = route.request().postDataJSON();
    admissions.push(route.request().postDataJSON());
    return route.fulfill({
      status: 202,
      json: {
        id,
        revision: project.revision,
        state: 'queued',
        request: { command: 'architecture_update' },
        execution: 'architect-run',
        gate: null,
        outcome: null,
      },
    });
  });
  return admissions;
}

async function architectResponses(page: Page, requests: string[]) {
  await page.route('**/architect-executions/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    return route.fulfill({ json: architectData(path) });
  });
  await page.route('**/architect-executions', (route) =>
    route.fulfill({
      json: {
        entries: [
          {
            execution: 'architect-run',
            startedAt: '2026-11-26T15:00:00Z',
            revision: project.revision,
          },
          { execution: 'older-run', startedAt: null, revision: project.revision },
        ],
      },
    }),
  );
}

function architectData(path: string) {
  if (path.endsWith('/events')) return { events: [] };
  if (path.endsWith('/metrics'))
    return { usage: { input_tokens: { reported: 2400 }, output_tokens: { reported: 300 } } };
  if (path.endsWith('/context'))
    return {
      component: 'architecture',
      activity: 'updating',
      request: { input: 'Captured architect assessment.', options: {} },
    };
  if (path.includes('/older-run/'))
    return { outcome: { kind: 'merged', commit: project.revision } };
  return {
    summary: 'Keep the accepted architecture.',
    evidence: [
      '/var/lib/arcnexus/state/evidence/model-response.json',
      'packages/architecture/src/request.ts:12',
    ],
    outcome: { kind: 'planned', summary: 'Keep the accepted architecture.' },
  };
}

async function verifyArchitectSelection(page: Page) {
  await page.getByRole('tab', { name: 'Information', exact: true }).click();
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  await chooseOption(page, 'Architect run', 'Run 1');
  await outcome.getByText('Verified on staging', { exact: true }).waitFor();
  assert.equal(await outcome.getByRole('link', { name: project.revision.slice(0, 8) }).count(), 1);
  await chooseOption(page, 'Architect run', 'Latest run');
  await outcome.getByText('No architecture changes proposed', { exact: true }).waitFor();
}
