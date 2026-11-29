import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('Architect Outcome preserves chronology across returning agents and opens the same response', async (t) => {
  const { application, page } = await browserPage(t);
  const requests = await outcomeResponses(page);
  await page.goto(new URL('/architect/', application.url).href);
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  await outcome.getByRole('list', { name: 'Verification evidence' }).waitFor();
  const group = outcome.getByRole('region', { name: 'Agent outcomes' });
  const circles = group.getByRole('button', { name: /^Response \d/ });
  await circles.last().waitFor();
  assert.deepEqual(await circles.allTextContents(), ['1', '2', '3']);
  assert.deepEqual(requests, []);
  await group.getByRole('button', { name: /Response 3.*Execution.*Testing/ }).click();
  await page
    .getByRole('dialog', { name: 'Final model response' })
    .getByText('Ownership checks passed.', { exact: true })
    .waitFor();
  assert.deepEqual(requests, ['3']);
});

async function outcomeResponses(page: Page) {
  await responses(page);
  await page.route('**/architect-executions', (route) =>
    route.fulfill({
      json: {
        entries: [{ execution: 'architect-run', revision: project.revision, active: false }],
      },
    }),
  );
  await page.route('**/architect-run/outcome', (route) =>
    route.fulfill({
      json: {
        outcome: { kind: 'merged' },
        agentResponses: [
          resultFixture('1', 'execution', 'implementation'),
          resultFixture('2', 'reviewer', 'assessment'),
          resultFixture('3', 'execution', 'testing'),
        ],
      },
    }),
  );
  return responseReads(page);
}

async function responseReads(page: Page) {
  const requests: string[] = [];
  await page.route('**/architect-run/agent-response?*', (route) => {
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
