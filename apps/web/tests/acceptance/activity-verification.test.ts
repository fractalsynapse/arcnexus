import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { downloadAudit } from '../fixtures/audit-download.js';
import { browserPage, project } from '../fixtures/plan-browser.js';
import { installRuns, journalObservation } from '../fixtures/run-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('Run shows Host verification only in Audit and preserves its raw records', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await verificationRoute(page);
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );

  const timeline = page.getByRole('log', { name: 'Task events' });
  const tabs = page.getByRole('tablist', { name: 'Event log' });
  await timeline.locator('summary').getByText('Team Verification', { exact: true }).click();
  await timeline.locator('summary').getByText('Testing', { exact: true }).click();
  await timeline.getByText('Agent progress stays visible.', { exact: true }).waitFor();
  assert.equal(await timeline.getByText(/verification results?/).count(), 0);
  await tabs.getByRole('tab', { name: 'Flow' }).click();
  const handoff = page.getByRole('region', { name: 'Selected handoff' });
  await handoff.locator('summary').getByText('Team Verification', { exact: true }).click();
  await handoff.locator('summary').getByText('Testing', { exact: true }).click();
  await handoff.getByText('Agent progress stays visible.', { exact: true }).waitFor();
  assert.equal(await page.getByText(/verification results?/).count(), 0);
  await tabs.getByRole('tab', { name: 'Audit' }).click();
  assert.equal(
    await page.locator('.arc-run-actor').getByText('Verification', { exact: true }).count(),
    3,
  );
  const results = page.getByText('1 verification result', { exact: true });
  for (const result of await results.all()) await result.click();
  await page.getByText('Reused · Passed', { exact: true }).waitFor();
  assert.equal(await page.getByText('owner-tests', { exact: true }).count(), 2);
  const frames = await downloadAudit<{ reusedFrom?: string }>(page);
  assert.deepEqual(
    frames.map(({ sequence }) => sequence),
    records.map((_, index) => String(index + 1)),
  );
  assert.equal(
    frames.find(({ sequence }) => sequence === '8')?.observation.reusedFrom,
    '/original.log',
  );
});

const milestone = 'team-verification';
const scope = { owner: 'team', activity: 'testing' };
const testCheck = { id: 'owner-tests', status: 0 };
const records = [
  { taskExecution: { revision: project.revision } },
  { plan: { milestones: [{ id: milestone, owner: 'team' }] } },
  {
    nativeStarted: {
      activation: 'team-testing',
      component: 'team',
      activity: 'testing',
      milestone,
    },
  },
  { message: 'Agent progress stays visible.', actor: { component: 'team', activity: 'testing' } },
  { nativeFinished: { activation: 'team-testing' } },
  { check: testCheck, scope, activityVerification: { mode: 'completion', milestone } },
  { activation: { owner: 'team', step: 'testing', milestone, outcome: { kind: 'completed' } } },
  { check: testCheck, scope, reusedFrom: '/original.log' },
  { check: { id: 'owner-build', status: 0 } },
];

function verificationRoute(page: Page) {
  return page.route(/\/run-executions\/left\/events(?:[?]|$)/, (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: records
        .map((record, index) => journalObservation(index + 1, 2, 'left', record))
        .join(''),
    }),
  );
}
