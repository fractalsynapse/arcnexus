import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Locator, Page } from 'playwright';
import { serveApi } from '../../../api/src/serve.js';
import {
  browserPage,
  openPlanTokenHistory,
  planData,
  plannerActivity,
  project,
} from '../fixtures/plan-browser.js';
import { preferenceRoutes } from '../fixtures/preferences.js';
import { downloadAudit } from '../fixtures/audit-download.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

const report = {
  summary: `**Compared the accepted goals.**\n\n- Commit \`${project.revision}\``,
  ratings: [
    {
      id: 'fixture-goal',
      alignment: 'strong',
      evidence: 'partial',
      reason: '**Evidence was retained.**',
      sources: [],
      observations: [],
    },
  ],
  comparison: ['**There is a gap in evidence.**'],
  changes: [{ id: 'fixture-goal', content: '# Revised goal' }],
  links: ['fixture-goal'],
  sources: [{ path: 'docs/charter.md', quote: 'Captured charter excerpt.' }],
};

const plannerStarted = {
  activation: 'planner-capture',
  ...plannerActivity,
};

test('Plan exposes the nested timeline, Flow, and a complete downloadable Audit', async (t) => {
  const opening =
    messageFrame(1, 201, { nativeStarted: plannerStarted }) +
    messageFrame(2, 201, scopedPlannerCall) +
    reviewerFrames() +
    messageFrame(6, 201, { message: undefined, unusual: { retained: true } });
  const fixture = await gateway(t, opening);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  await page.goto(application.url);
  const log = page.getByRole('log', { name: 'Planning events' });
  await log.getByText('Message 1', { exact: true }).waitFor();
  await log.getByText('Reviewer · Assessment', { exact: true }).waitFor();
  const tabs = page.getByRole('tablist', { name: 'Event log' });
  assert.equal(await tabs.evaluate((list) => getComputedStyle(list).justifyContent), 'center');
  assert.equal(
    await tabs.getByRole('tab', { name: 'Timeline' }).getAttribute('aria-selected'),
    'true',
  );
  await verifyGroupedCall(log);
  await tabs.getByRole('tab', { name: 'Flow' }).click();
  await verifyFlowQuestion(page);
  await tabs.getByRole('tab', { name: 'Audit' }).click();
  await log.getByText('Reviewer · Assessment', { exact: true }).waitFor();
  await verifyReadableAudit(page, log);
  await verifyContextFormatting(page);
});

const scopedPlannerCall = {
  actor: undefined,
  message: undefined,
  operation: { name: 'list-files' },
  scope: { owner: plannerActivity.component, activity: plannerActivity.activity },
};

async function verifyFlowQuestion(page: Page) {
  await page.getByRole('button', { name: /Planner → Reviewer/ }).click();
  const detail = page.getByRole('region', { name: 'Selected handoff' });
  await detail.getByText('Reviewing staged work.').waitFor();
  const question = detail.locator('summary').filter({ hasText: 'Human question' });
  await question.waitFor();
  assert.equal(await question.locator('..').getAttribute('open'), null);
  await question.click();
  await detail.getByText('Use the verified baseline.', { exact: true }).waitFor();
}

async function verifyReadableAudit(page: Page, log: Locator) {
  assert.equal(await log.getByText('unusual', { exact: true }).count(), 0);
  assert.equal(await log.getByText('Recorded event', { exact: true }).count(), 0);
  await page.getByText('6 recorded events', { exact: true }).waitFor();
  await verifyGroupedCall(log);
  await verifyAuditDownload(page);
}

async function verifyGroupedCall(log: Locator) {
  const group = log.locator('article.arc-plan-event').filter({ hasText: 'Message 1' });
  await group.getByText('1 operation', { exact: true }).click();
  await group.getByText('list-files', { exact: true }).waitFor();
}

async function verifyAuditDownload(page: Page) {
  const frames = await downloadAudit<{ unusual?: { retained: boolean } }>(page);
  assert.deepEqual(
    frames.map(({ sequence }) => sequence),
    ['1', '2', '3', '4', '5', '6'],
  );
  assert.deepEqual(frames.at(-1)?.observation.unusual, { retained: true });
}

function reviewerFrames() {
  const activation = 'reviewer-capture';
  return (
    messageFrame(3, 201, {
      message: undefined,
      nativeStarted: { activation, component: 'reviewer', activity: 'assessment' },
    }) +
    messageFrame(4, 201, {
      message: undefined,
      nativeEvent: {
        activation,
        event: {
          item: { id: 'status', type: 'agent_message', text: 'Reviewing staged work.' },
        },
      },
    }) +
    messageFrame(5, 201, {
      message: undefined,
      actor: { component: 'reviewer', activity: 'assessment' },
      clarification: { question: 'Which baseline?', answer: 'Use the verified baseline.' },
    })
  );
}

async function verifyContextFormatting(page: Page) {
  await page.getByRole('tab', { name: 'Context', exact: true }).click();
  await page.getByText('Captured model request', { exact: true }).waitFor();
  const tabs = page.getByRole('tablist', { name: 'Model request sections' });
  assert.equal(await tabs.evaluate((list) => getComputedStyle(list).borderBottomStyle), 'solid');
  await page.getByRole('tab', { name: 'Task', exact: true }).click();
  await page.getByText('Recorded Planner instruction.', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await verifyYamlDisclosure(page);
  await page.getByRole('tab', { name: 'Standards', exact: true }).click();
  await page.getByRole('heading', { name: 'Recorded quality standard', exact: true }).waitFor();
}

async function verifyYamlDisclosure(page: Page) {
  const yaml = page.getByRole('tabpanel', { name: 'Activity', exact: true });
  assert.equal(await yaml.evaluate((panel) => getComputedStyle(panel).borderTopStyle), 'solid');
  const settings = yaml.locator('summary').filter({ hasText: 'settings' });
  assert.equal(await settings.count(), 1);
  assert.equal(await yaml.getByText('Verify rubric', { exact: true }).count(), 0);
  await settings.click();
  await yaml.locator('summary').filter({ hasText: 'steps' }).click();
  await yaml.getByText('Verify rubric', { exact: true }).waitFor();
  await settings.click();
  await yaml.getByText('Verify rubric', { exact: true }).waitFor({ state: 'detached' });
  await yaml.getByRole('button', { name: /View source.*YAML source/ }).click();
  const source = page.getByRole('dialog', { name: 'YAML source' });
  await source
    .locator('code.language-yaml')
    .getByText('# Keep this comment', { exact: true })
    .waitFor();
  await source.getByRole('button', { name: 'Close' }).click();
}

test('live metrics and the complete Planner report update with Event log disabled', async (t) => {
  const fixture = await gateway(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  await page.goto(application.url);
  const outcome = page.getByRole('region', { name: 'Planner outcome' });
  await outcome.getByText('Mapping in progress.', { exact: true }).waitFor();
  await hideEventLog(page);
  fixture.finish();
  assert.equal(await page.getByRole('log', { name: 'Planning events' }).count(), 0);
  await verifyPlannerSummary(outcome);
  await page.getByText('2.0K / 0.0K', { exact: true }).waitFor();
  await verifyReportTabs(page, outcome);
  assert.equal(await outcome.getByRole('link', { name: 'Issue #746' }).count(), 1);
  await verifyOverview(page, outcome);
});

async function verifyOverview(page: Page, outcome: Locator) {
  const metrics = page.getByRole('region', { name: 'Planner metrics' });
  await metrics.getByText('Wall time', { exact: true }).waitFor();
  await metrics.getByText('Agent elapsed', { exact: true }).waitFor();
  await metrics.getByText('91.5%', { exact: true }).waitFor();
  const tools = metrics.locator('details').filter({ hasText: 'Tools by frequency' });
  assert.equal(await tools.getAttribute('open'), null);
  await tools.locator('summary').click();
  await tools.getByText('list-files', { exact: true }).waitFor();
  const checklist = outcome.getByRole('list', { name: 'Verification evidence' });
  await checklist.getByText('Independent review', { exact: true }).waitFor();
  await checklist.getByText('In progress', { exact: true }).waitFor();
  const pr = outcome.getByRole('link', { name: 'Staging PR created', exact: true });
  assert.equal(await pr.getAttribute('href'), 'https://github.com/example/plan/pull/747');
}

test('Planner goal links open new and existing files at delivery and removed files at capture', async (t) => {
  const delivered = 'd'.repeat(40);
  const { page, goals } = await goalLinksView(t, { kind: 'merged', commit: delivered });
  for (const [id, revision] of [
    ['new-goal', delivered],
    ['fixture-goal', delivered],
    ['removed-goal', project.revision],
  ]) {
    const link = goals.getByRole('link', { name: id, exact: true });
    await link.waitFor();
    assert.equal(
      new URL((await link.getAttribute('href'))!, page.url()).searchParams.get('revision'),
      revision,
    );
  }
});

test('a proposed goal opens its retained draft while delivery is pending', async (t) => {
  const { page, goals } = await goalLinksView(t, { kind: 'blocked' });
  assert.equal(await goals.getByRole('link', { name: 'new-goal' }).count(), 0);
  await goals.getByRole('button', { name: /new-goal/ }).click();
  await page
    .getByRole('dialog', { name: 'Proposed document new-goal' })
    .getByRole('heading', { name: 'New goal' })
    .waitFor();
});

async function goalLinksView(t: TestContext, outcome: { kind: string; commit?: string }) {
  const fixture = await gateway(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  const goalLinksReport = {
    ...report,
    links: ['fixture-goal', 'new-goal', 'removed-goal'],
    changes: [
      { id: 'new-goal', content: '# New goal' },
      { id: 'removed-goal', content: null },
    ],
  };
  await preferenceRoutes(page);
  await page.route('**/outcome', (route) =>
    route.fulfill({ json: { active: false, outcome, report: goalLinksReport } }),
  );
  await page.goto(application.url);
  await page.getByRole('tab', { name: /Goal links/ }).click();
  return { page, goals: page.getByRole('tabpanel', { name: /Goal links/ }) };
}

test('elapsed clocks advance locally and token history uses recorded reports', async (t) => {
  const fixture = await gateway(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  await page.clock.install();
  await page.goto(application.url);
  const metrics = page.getByRole('region', { name: 'Planner metrics' });
  await metrics.getByText('01:00:00', { exact: true }).waitFor();
  await page.clock.runFor(1000);
  await metrics.getByText('01:00:01', { exact: true }).waitFor();
  await metrics.getByText('00:00:16', { exact: true }).waitFor();
  const tokens = metrics.getByRole('button', { name: /1\.0K \/ 0\.0K.*Reported tokens/ });
  assert.equal(await tokens.count(), 1);
  assert.equal(await metrics.getByText('Token history', { exact: true }).count(), 0);
  const { table } = await openPlanTokenHistory(page);
  await table.getByRole('row', { name: /Run 1.*1\.0K \/ 0\.0K/ }).waitFor();
});

test('live measurements catch up when the notice connection closes during a handoff', async (t) => {
  const fixture = await gateway(t);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  await page.goto(application.url);
  const metrics = page.getByRole('region', { name: 'Planner metrics' });
  await metrics.getByText('1.0K / 0.0K', { exact: true }).waitFor();
  fixture.finish(true);
  await metrics.getByText('2.0K / 0.0K', { exact: true }).waitFor();
  await metrics.getByText('00:00:45', { exact: true }).waitFor();
  await page
    .getByRole('status', { name: 'Live run updates disconnected' })
    .waitFor({ state: 'hidden' });
});

async function verifyReportTabs(page: Page, outcome: Locator) {
  const tabs = outcome.getByRole('tablist', { name: 'Planner report' });
  assert.equal(await tabs.count(), 1);
  const ratings = tabs.getByRole('tab', { name: 'Ratings', exact: true });
  assert.equal(await ratings.getAttribute('aria-selected'), 'true');
  assert.equal(await outcome.getByRole('tabpanel').count(), 1);
  await ratings.press('ArrowRight');
  await outcome
    .getByRole('tabpanel', { name: 'Comparison' })
    .locator('strong')
    .getByText('There is a gap in evidence.')
    .waitFor();
  await ratings.click();
  await outcome.getByRole('button', { name: /Details.*fixture-goal/ }).click();
  const rating = page.getByRole('dialog', { name: 'Rating for fixture-goal' });
  await rating.locator('strong').getByText('Evidence was retained.', { exact: true }).waitFor();
  await rating.getByRole('button', { name: 'Close' }).click();
  await tabs.getByRole('tab', { name: 'Changes', exact: true }).click();
  await outcome.getByRole('button', { name: /View proposal.*fixture-goal/ }).click();
  const proposal = page.getByRole('dialog', { name: 'Proposed document fixture-goal' });
  await proposal.getByRole('heading', { name: 'Revised goal' }).waitFor();
  await proposal.getByRole('button', { name: 'Close' }).click();
  await tabs.getByRole('tab', { name: 'Sources', exact: true }).click();
  await outcome
    .getByRole('tabpanel', { name: 'Sources' })
    .getByText('Captured charter excerpt.')
    .waitFor();
  assert.equal(await outcome.locator('summary').count(), 0);
}

async function verifyPlannerSummary(outcome: Locator) {
  await outcome
    .locator('strong')
    .getByText('Compared the accepted goals.', { exact: true })
    .waitFor();
  const revision = outcome.getByRole('listitem').getByRole('link', {
    name: project.revision.slice(0, 8),
    exact: true,
  });
  assert.equal(
    await revision.getAttribute('href'),
    project.remote.replace(/\.git$/, '') + '/commit/' + project.revision,
  );
  assert.ok(!(await outcome.innerText()).includes(project.revision));
}

test('the event log grows with the page and follows new entries only at the tail', async (t) => {
  const opening = Array.from({ length: 40 }, (_, index) => messageFrame(index + 1)).join('');
  const fixture = await gateway(t, opening);
  const { application, page } = await browserPage(t, new URL(fixture.url));
  await preferenceRoutes(page);
  await page.goto(application.url);
  const log = page.getByRole('log', { name: 'Planning events' });
  await log.getByText('Message 40', { exact: true }).waitFor();
  assert.equal(await log.evaluate((item) => getComputedStyle(item).overflowY), 'visible');
  await scrollPage(page, 'end');
  const previous = await page.evaluate(() => scrollY);
  fixture.event(messageFrame(41));
  await log.getByText('Message 41', { exact: true }).waitFor();
  await page.waitForFunction((position) => scrollY > position, previous);
  await scrollPage(page, 'start');
  fixture.event(messageFrame(42));
  await log.getByText('Message 42', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
});

function scrollPage(page: Page, edge: 'start' | 'end') {
  return page.evaluate(
    (position) =>
      new Promise<void>((resolve) => {
        window.addEventListener('scroll', () => resolve(), { once: true });
        window.scrollTo(0, position === 'start' ? 0 : document.documentElement.scrollHeight);
      }),
    edge,
  );
}

for (const [kind, keepHistory] of [
  ['failed', false],
  ['planned', false],
  ['blocked', true],
] as const) {
  test('the same Plan execution opens another journal run after ' + kind, async (t) => {
    const fixture = await gateway(t, messageFrame(1, 201, { outcome: { kind } }));
    const { application, page } = await browserPage(t, new URL(fixture.url));
    await preferenceRoutes(page);
    await page.goto(application.url);
    const log = page.getByRole('log', { name: 'Planning events' });
    const original = log.getByText('Message 1', { exact: true });
    await original.waitFor();
    fixture.event(messageFrame(2, 202));
    await log.getByText('Message 2', { exact: true }).waitFor();
    assert.equal(await original.count(), keepHistory ? 1 : 0);
  });
}

function messageFrame(sequence: number, run?: number, detail?: object) {
  const frame = {
    sequence: String(sequence),
    run,
    taskID: 'plan-live',
    timestamp: null,
    observation: { actor: plannerActivity, message: 'Message ' + sequence, ...detail },
  };
  return 'id: cursor-' + sequence + '\nevent: observation\ndata: ' + JSON.stringify(frame) + '\n\n';
}

async function hideEventLog(page: Page) {
  await page.getByRole('button', { name: 'Plan page settings' }).click();
  await page.getByRole('button', { name: 'Remove Event log' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('region', { name: 'Plan page settings' }).waitFor({ state: 'hidden' });
}

async function gateway(t: TestContext, opening = '') {
  let finished = false;
  const notice = 'event: plan-change\ndata: null\n\n';
  const notices = liveFeed(notice);
  const activity = liveFeed(opening);
  const application = await serveApi(async (request) => {
    const path = new URL(request.url).pathname;
    if (
      path.endsWith('/plan-executions') &&
      request.headers.get('accept') === 'text/event-stream'
    ) {
      return notices.response();
    }
    if (path.endsWith('/events')) return activity.response();
    return Response.json(planFixture(path, finished));
  });
  t.after(() => {
    application.server.closeAllConnections();
    application.server.close();
  });
  return {
    url: application.url,
    event: activity.send,
    finish(disconnect = false) {
      finished = true;
      if (disconnect) notices.close();
      else notices.send(notice);
    },
  };
}

function liveFeed(opening: string) {
  let changes: ReadableStreamDefaultController<Uint8Array> | undefined;
  const send = (frame: string) => changes?.enqueue(new TextEncoder().encode(frame));
  return {
    send,
    close: () => changes?.close(),
    response: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            changes = controller;
            if (opening) send(opening);
          },
          cancel() {
            changes = undefined;
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  };
}

function planFixture(path: string, finished: boolean) {
  if (path.endsWith('/plan-executions'))
    return { entries: [{ execution: 'plan-live', revision: project.revision, active: true }] };
  if (path.endsWith('/outcome'))
    return {
      active: true,
      issue: '746',
      pull: { url: 'https://github.com/example/plan/pull/747' },
      verificationProgress: { review: { state: 'active', detail: 'In progress' } },
      outcome: { summary: 'Mapping in progress.' },
      ...(finished && { report }),
    };
  if (path.endsWith('/metrics')) return planMeasurements(finished);
  if (path.endsWith('/tool-counts')) return { entries: [{ name: 'list-files', calls: 12 }] };
  if (path.endsWith('/token-history'))
    return {
      samples: [{ sequence: '6', timestamp: '2026-11-26T02:30:49.000Z', input: 1000, output: 0 }],
    };
  if (path.endsWith('/context')) return capturedContext;
  return planData('/api' + path);
}

function planMeasurements(finished: boolean) {
  return {
    wallElapsedMs: 3600000,
    processingElapsedMs: 60000,
    nativeElapsedMs: finished ? 45000 : 15000,
    profiles: [{ activeActivations: finished ? 0 : 1 }],
    usage: {
      input_tokens: { reported: finished ? 2000 : 1000 },
      output_tokens: { reported: 0 },
      cached_input_tokens: { reported: finished ? 1830 : 915 },
    },
  };
}

const capturedContext = {
  request: {
    input: [
      '## Task\nSource: Task inputs supplied at activation\n\nRecorded Planner instruction.',
      '## Activity\nSource: planner.yaml (activities.planning)\n\n# Keep this comment\ncomponent: planner\nsettings:\n  steps:\n    - Verify rubric',
      '## Standards\nSource: planner.yaml\n\nSource: docs/quality.md\n--- BEGIN docs/quality.md ---\n# Recorded quality standard\n--- END docs/quality.md ---',
    ].join('\n\n'),
    options: { model: 'fixture-model' },
  },
};
