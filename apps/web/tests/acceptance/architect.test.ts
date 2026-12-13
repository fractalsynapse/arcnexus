import assert from 'node:assert/strict';
import test from 'node:test';
import type { Locator, Page } from 'playwright';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';
import { chooseOption } from '../fixtures/browser-select.js';
import { observationFeed } from '../fixtures/observation-feed.js';
import { downloadAudit } from '../fixtures/audit-download.js';
import { architectMetrics, verifyOptimizationMetrics } from '../fixtures/architect-optimization.js';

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
  await verifyOptimizationMetrics(page);
  assert.ok(!requests.some((path) => path.endsWith('/context')));
  await page.getByRole('tab', { name: 'Context', exact: true }).click();
  await page.getByText('Captured model request', { exact: true }).waitFor();
  await page.getByText('architecture / updating', { exact: true }).waitFor();
  assert.ok(!requests.some((path) => path.includes('/plan-executions')));
  await verifyArchitectSelection(page);
});

test('Architect retries the selected failed receipt from the header with its displayed version', async (t) => {
  const { application, page } = await browserPage(t);
  await architectResponses(page, await responses(page));
  const admissions = await resumableArchitecture(page);
  await page.goto(new URL('/architect/', application.url).href);
  const outcome = page.getByRole('region', { name: 'Architect outcome' });
  assert.equal(
    await outcome
      .getByText('Execution failed', { exact: true })
      .getAttribute('data-evidence-state'),
    'failed',
  );
  const retry = page.waitForResponse('**/retry');
  await page
    .locator('.arc-page-context')
    .getByRole('button', { name: 'Retry', exact: true })
    .click();
  await retry;
  assert.deepEqual(admissions, [{ version: '7' }]);
});

test('Architect traces a supplier repair and displays one merge receipt', async (t) => {
  const { application, page } = await browserPage(t);
  await page.setViewportSize({ width: 360, height: 780 });
  await architectResponses(page, await responses(page));
  await page.route('**/architect-run/events', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: supplierRepairFeed() }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  const log = page.getByRole('log', { name: 'Architecture events' });
  await log.getByText('Native Fixture', { exact: true }).click();
  await log.getByText('Testing · Attempt 3', { exact: true }).click();
  await log.getByText('The fixture passed after repair.', { exact: true }).waitFor();
  assert.equal(await log.getByText('merged', { exact: true }).count(), 0);
  assert.equal(await log.getByText('Delivery resumed', { exact: true }).count(), 0);
  await verifySupplierFlow(page);
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  await log.getByText('Delivery resumed', { exact: true }).waitFor();
  assert.equal(await log.getByText('merged', { exact: true }).count(), 1);
  await verifyMergedRecords(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

async function verifyMergedRecords(page: Page) {
  const frames = await downloadAudit<{ outcome?: { kind: string } }>(page);
  assert.deepEqual(
    frames
      .filter(({ observation }) => observation.outcome?.kind === 'merged')
      .map(({ run, parent }) => [run, parent]),
    [
      [3, 2],
      [2, undefined],
    ],
  );
}

async function verifySupplierFlow(page: Page) {
  await page.getByRole('tab', { name: 'Flow', exact: true }).click();
  const architectureDelivery = page.getByRole('button', { name: /Architect → Director/ });
  await architectureDelivery.click();
  const detail = page.getByRole('region', { name: 'Selected handoff' });
  await verifyFlowPlacement(page, architectureDelivery);
  await detail.getByText('Delivery Direction', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Cli App → Execution/ }).click();
  await detail.getByText(supplierLink.request.reason, { exact: true }).waitFor();
  await detail.getByText('Native Fixture', { exact: true }).waitFor();
  await page
    .getByRole('button', { name: /Execution → Testing/ })
    .first()
    .click();
  await detail.getByText('Native Fixture', { exact: true }).click();
  await detail.getByText('Testing · Attempt 2', { exact: true }).waitFor();
  assert.equal(await detail.getByText(/^Testing · Attempt 3$/).count(), 0);
  await page.getByRole('button', { name: /Execution → Cli App/ }).click();
  await detail.getByText('The corrected fixture is available.', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Cli App → Verification → Cli App/ }).click();
  await detail.getByText('The prior check is reusable.', { exact: true }).waitFor();
  await detail.getByText('Prior Check', { exact: true }).waitFor();
}

async function verifyFlowPlacement(page: Page, handoff: Locator) {
  const inline = handoff.locator('..').getByRole('region', { name: 'Selected handoff' });
  const flow = page.locator('.arc-run-flow');
  const beside = flow.locator(':scope > .arc-run-flow-detail');
  await inline.waitFor();
  await page.setViewportSize({ width: 1440, height: 780 });
  await beside.waitFor();
  await flow.evaluate((element) => element.style.setProperty('inline-size', '26rem'));
  await inline.waitFor();
  await flow.evaluate((element) => element.style.removeProperty('inline-size'));
  await beside.waitFor();
  assert.equal(await handoff.getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 360, height: 780 });
  await inline.waitFor();
}

const priorSupplier = { id: 'prior-check', owner: 'verification' };
const supplierPlan = {
  milestones: [
    { id: 'cli-work', owner: 'cli-app' },
    { id: 'native-fixture', owner: 'execution' },
    priorSupplier,
  ],
};

const supplierLink = {
  milestone: 'native-fixture',
  request: { owner: 'execution', requester: 'cli-work', reason: 'CLI needs the native fixture.' },
};

const supplierAttempts = [
  ...fixtureAttempt('first', 'The fixture needs a repair.', 'repair'),
  fixtureRepair('Fix the configuration.'),
  ...fixtureAttempt('retry', 'The fixture needs another repair.', 'repair'),
  fixtureRepair('Fix the assertion.'),
  ...fixtureAttempt(
    'final',
    'The fixture passed after repair.',
    'completed',
    'The corrected fixture is available.',
  ),
];

const priorCheckFrames = [
  ...fixtureAttempt(
    'prior',
    'Saved evidence from the earlier check.',
    'completed',
    'The prior check is reusable.',
    priorSupplier,
  ),
  {
    plan: supplierPlan,
    supplier: {
      milestone: priorSupplier.id,
      request: {
        owner: priorSupplier.owner,
        requester: 'cli-work',
        reason: 'Reuse the previous check.',
      },
    },
  },
];

const deliveryOutcome = {
  kind: 'merged',
  commit: project.revision,
  evidence: [project.remote.replace(/\.git$/, '') + '/pull/42'],
};

function supplierRepairFeed() {
  const observations = [
    { architectureDelivery: 'approved-proposal' },
    { message: 'Delivery resumed' },
    {
      nativeStarted: {
        activation: 'direction',
        component: 'direction',
        activity: 'delivery-direction',
        role: 'director',
      },
    },
    { nativeFinished: { activation: 'direction' } },
    { plan: supplierPlan },
    ...priorCheckFrames,
    { plan: supplierPlan, supplier: supplierLink },
    ...supplierAttempts,
    { outcome: deliveryOutcome },
    { outcome: { ...deliveryOutcome, evidence: [...deliveryOutcome.evidence, 'parent record'] } },
  ];
  return observationFeed(observations, (index) =>
    supplierRepairScope(index, observations.length - 1),
  );
}

function supplierRepairScope(index: number, last: number) {
  if (index === 0) return { taskID: 'architect-run', run: 1 };
  if (index === 1 || index === last) return { taskID: 'architect-run', run: 2 };
  return { taskID: 'delivery-run', run: 3, parent: 2 };
}

function fixtureRepair(reason: string) {
  return { repair: { milestone: supplierLink.milestone, activity: 'testing', reason } };
}

function fixtureAttempt(
  activation: string,
  text: string,
  kind: string,
  answer?: string,
  supplier = { id: supplierLink.milestone, owner: supplierLink.request.owner },
) {
  const component = supplier.owner;
  const activity = 'testing';
  const milestone = supplier.id;
  return [
    { nativeStarted: { activation, component, activity, milestone, role: 'steward' } },
    { nativeEvent: { activation, event: { item: { type: 'agent_message', text } } } },
    { nativeFinished: { activation, durationMs: 1250 } },
    { activation: { owner: component, step: activity, milestone, outcome: { kind, answer } } },
  ];
}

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
  const frame = JSON.stringify({
    sequence: '1',
    timestamp: null,
    observation: { message, actor: { component: 'architecture', activity: 'updating' } },
  });
  await page.route('**/architect-run/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'id: opening\nevent: observation\ndata: ' + frame + '\n\n',
    }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  const log = page.getByRole('log', { name: 'Architecture events' });
  await verifyMessageReferences(log, sha, href);
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  await verifyMessageReferences(log, sha, href);
});

async function verifyMessageReferences(
  log: import('playwright').Locator,
  sha: string,
  href: string,
) {
  const message = log.getByText(/Checked the captured revision/);
  await message.scrollIntoViewIfNeeded();
  const text = await message.innerText();
  assert.ok(!text.includes(sha));
  const short = sha.slice(0, 8);
  assert.ok(text.includes(`against ${short}:docs/guide.md and commit abc12345`));
  const links = log.getByRole('link', { name: short, exact: true });
  assert.deepEqual(
    await links.evaluateAll((elements) => elements.map((element) => element.getAttribute('href'))),
    [href, href, href],
  );
}

test('the final response opens a readable dialog from Timeline and Audit', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 660 },
  });
  await architectResponses(page, await responses(page));
  await finalResponseFeed(page);
  await page.goto(new URL('/architect/', application.url).href);
  const log = page.getByRole('log');
  await log.getByText('Ownership Audit Completion', { exact: true }).click();
  await log.getByText('Review', { exact: true }).click();
  await log.getByText('Checking the recorded evidence.', { exact: true }).waitFor();
  await verifyFinalResponse(page);
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  await verifyFinalResponse(page);
});

const completedFixtureResponse = JSON.stringify({
  kind: 'completed',
  summary: '**Ownership checks passed.**',
  evidence: ['packages/execution/src/check.ts'],
  details: { checks: [{ name: '**Ownership audit**', passed: true }], source: null },
  JSON: 'Model-provided explanation',
});

function finalResponseFeed(page: Page) {
  const activation = 'ownership-audit-response';
  const start = {
    nativeStarted: {
      activation,
      component: 'execution',
      activity: 'review',
      milestone: 'ownership-audit-completion',
    },
  };
  return page.route('**/architect-run/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: observationFeed([
        start,
        finalFixtureMessage(activation, 'progress', 'Checking the recorded evidence.'),
        finalFixtureMessage(activation, 'result', completedFixtureResponse),
        finalFixtureMessage(activation, 'result', 'A late update', 'item.updated'),
        { nativeFinished: { activation, durationMs: 1200 } },
      ]),
    }),
  );
}

function finalFixtureMessage(
  activation: string,
  id: string,
  text: string,
  type = 'item.completed',
) {
  return {
    nativeEvent: {
      activation,
      event: { type, item: { id, type: 'agent_message', text } },
    },
  };
}

async function verifyFinalResponse(page: Page) {
  const trigger = page.getByRole('button', { name: /^View final model response/ });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Final model response' });
  await dialog.locator('strong').getByText('Ownership checks passed.').waitFor();
  await dialog.getByRole('tab', { name: 'Evidence', exact: true }).click();
  await dialog.getByText('packages/execution/src/check.ts', { exact: true }).waitFor();
  await dialog.getByRole('tab', { name: 'Details', exact: true }).click();
  await dialog.locator('strong').getByText('Ownership audit', { exact: true }).waitFor();
  await dialog.getByText('Yes', { exact: true }).waitFor();
  assert.equal(await dialog.locator('.arc-structured-entry').count(), 0);
  await dialog.getByRole('tab', { name: 'JSON (field)', exact: true }).click();
  await dialog.getByText('Model-provided explanation', { exact: true }).waitFor();
  await dialog.getByRole('tab', { name: 'JSON', exact: true }).click();
  await dialog.getByText('"summary"', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}

const failedArchitectRun = {
  execution: 'architect-run',
  outcome: { kind: 'failed', reason: 'Delivery stopped' },
};

async function resumableArchitecture(page: Page) {
  await page.route('**/architect-run/outcome', (route) =>
    route.fulfill({ json: failedArchitectRun }),
  );
  const receipt = {
    id: '76109a05-a99d-475f-807a-6204f208a036',
    revision: project.revision,
    state: 'finished',
    request: { command: 'architecture_update' },
    execution: failedArchitectRun.execution,
    gate: null,
    outcome: failedArchitectRun.outcome,
    retryable: true,
    version: '7',
  };
  await page.route('**/commands/executions/' + receipt.execution, (route) =>
    route.fulfill({ json: receipt }),
  );
  const admissions: unknown[] = [];
  await page.route('**/commands/' + receipt.id + '/retry', (route) => {
    admissions.push(route.request().postDataJSON());
    return route.fulfill({
      status: 202,
      json: { ...receipt, state: 'queued', retryable: false, version: '8', outcome: null },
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
  if (path.endsWith('/metrics')) return architectMetrics;
  if (path.endsWith('/context'))
    return {
      component: 'architecture',
      activity: 'updating',
      request: { input: 'Captured architect assessment.', options: {} },
    };
  if (path.includes('/older-run/'))
    return {
      outcome: { kind: 'merged', commit: project.revision },
      issue: '12',
      pull: { url: 'https://github.com/example/plan/pull/13', state: 'merged' },
      changedPaths: ['.arc/architecture/components/sample.yaml'],
      verificationProgress: { ownership: { state: 'passed', detail: 'Passed' } },
    };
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
  assert.equal(
    await outcome
      .getByText('Verified on staging', { exact: true })
      .getAttribute('data-evidence-state'),
    'passed',
  );
  await verifyDeliveryReferences(outcome);
  assert.equal(await outcome.getByRole('link', { name: project.revision.slice(0, 8) }).count(), 1);
  await chooseOption(page, 'Architect run', 'Latest run');
  await outcome.getByText('No architecture changes proposed', { exact: true }).waitFor();
}

async function verifyDeliveryReferences(outcome: Locator) {
  const check = outcome.getByRole('listitem').filter({ hasText: 'Ownership check' });
  assert.equal(await check.getAttribute('data-evidence-state'), 'passed');
  const link = outcome.getByRole('link', { name: 'Staging PR merged', exact: true });
  assert.equal(await link.getAttribute('href'), 'https://github.com/example/plan/pull/13');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match(await outcome.innerText(), /Issue #12\s+1 file changed\s+Staging PR merged/);
}
