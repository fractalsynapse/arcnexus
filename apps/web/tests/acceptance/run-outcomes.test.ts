import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';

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
    await dialog.getByText('Ownership checks passed.', { exact: true }).waitFor();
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
        message: JSON.stringify({ kind: 'completed', summary: '**Ownership checks passed.**' }),
      },
    });
  });
  return requests;
}

function resultFixture(sequence: string, component: string, activity: string) {
  return {
    sequence,
    timestamp: null,
    actor: { component, activity },
  };
}
