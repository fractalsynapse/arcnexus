import assert from 'node:assert/strict';
import test from 'node:test';
import type { Locator, Page } from 'playwright';
import { downloadAudit } from '../fixtures/audit-download.js';
import { browserPage, project } from '../fixtures/plan-browser.js';
import { installRuns, journalObservation } from '../fixtures/run-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('Run groups executed and reused verification with their activity and keeps independent evidence visible', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await verificationRoute(page);
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );

  const timeline = page.getByRole('log', { name: 'Task events' });
  const tabs = page.getByRole('tablist', { name: 'Event log' });
  await verifyChecklist(timeline);
  await timeline.locator('.arc-run-actor').getByText('Verification', { exact: true }).waitFor();
  await tabs.getByRole('tab', { name: 'Flow' }).click();
  await verifyChecklist(page.getByRole('region', { name: 'Selected handoff' }));
  await tabs.getByRole('tab', { name: 'Audit' }).click();
  const frames = await downloadAudit<{ reusedFrom?: string }>(page);
  assert.deepEqual(
    frames.map(({ sequence }) => sequence),
    records.map((_, index) => String(index + 1)),
  );
  assert.equal(
    frames.find(({ sequence }) => sequence === '7')?.observation.reusedFrom,
    '/original.log',
  );
});

async function verifyChecklist(scope: Locator) {
  await scope.locator('summary').getByText('Team Verification', { exact: true }).click();
  await scope.locator('summary').getByText('Testing', { exact: true }).click();
  await scope.getByText('2 verification results', { exact: true }).click();
  await scope.getByText('Reused · Passed', { exact: true }).waitFor();
  assert.equal(await scope.getByText('owner-tests', { exact: true }).count(), 2);
  assert.equal(await scope.getByText(/^[12] operations?$/).count(), 0);
}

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
