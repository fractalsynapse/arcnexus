import assert from 'node:assert/strict';
import test from 'node:test';
import type { Locator, Page } from 'playwright';
import type { Receipt } from '../../../../packages/commands/src/browser.js';
import {
  browserPage,
  fixtureContent,
  fixtureGoal,
  project,
  responses,
} from '../fixtures/plan-browser.js';
import { chooseOption } from '../fixtures/browser-select.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

const left = receipt('76109a01-a99d-475f-807a-6204f208a036', 'left');
const right = receipt('76109a02-a99d-475f-807a-6204f208a036', 'right');

test('Run shows each task in the shared workspace and stops only the selected receipt', async (t) => {
  const { application, page } = await browserPage(t);
  const { stopped } = await installRuns(page);
  await page.goto(new URL('/run/?project=' + project.id + '&execution=left', application.url).href);
  const log = page.getByRole('log', { name: 'Task events' });
  await log.getByText('Journal for left', { exact: true }).waitFor();
  await log.getByText('Progress before the Host exited', { exact: true }).waitFor();
  assert.equal(await log.getByText('Journal for right', { exact: true }).count(), 0);
  const acknowledgement = page.waitForResponse('**/cancel');
  await page.getByRole('button', { name: 'Stop task', exact: true }).click();
  await acknowledgement;
  assert.equal(stopped(), left.id);
  await chooseOption(page, 'Run run', 'Latest run');
  await log.getByText('Journal for right', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Stop task', exact: true }).waitFor();
});

test('Run keeps live task lanes visible while searching finished runs', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  const done: Receipt = {
    ...receipt('76109a03-a99d-475f-807a-6204f208a036', 'previous'),
    state: 'finished',
  };
  await page.route('**/commands/runs', (route) =>
    route.fulfill({ json: { entries: [left, right, done].map(lane) } }),
  );
  const query = page.getByLabel('Search task history');
  await page.goto(application.url + '/run/');
  await page.getByRole('link', { name: 'Goal previous' }).waitFor();
  await query.fill('unrelated');
  await page.getByRole('link', { name: 'Goal previous' }).waitFor({ state: 'hidden' });
  const active = page.getByRole('region', { name: 'Active tasks' });
  await active.getByRole('link', { name: 'Goal right' }).waitFor();
  await active.getByRole('link', { name: 'Goal left' }).click();
  await page.getByRole('log', { name: 'Task events' }).getByText('Journal for left').waitFor();
  await page.getByText('Goal left', { exact: true }).waitFor();
});

test('Run shows the complete task instruction and goal name on hover', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 680, height: 720 },
  });
  const { instruction, goalName } = await hoverRunRoutes(page);
  await page.goto(application.url + '/run/');
  const preview = page.locator('.arc-tooltip:popover-open');
  await page.getByRole('link', { name: /Retain the original worker receipt/ }).hover();
  assert.equal(await preview.textContent(), instruction);
  await preview.hover();
  await page.mouse.wheel(0, 720);
  await page.waitForFunction(() => {
    const tooltip = document.querySelector('.arc-tooltip:popover-open');
    return tooltip && tooltip.scrollTop > 0;
  });
  await page.getByRole('link', { name: goalName }).hover();
  assert.equal(await preview.textContent(), goalName + '\n\nA shorter description.');
});

async function hoverRunRoutes(page: Page) {
  await installRuns(page);
  const start =
    'Retain the original worker receipt and all approved evidence across staging repair.';
  const instruction = [
    start,
    'Continue on the same timeline after the new checks pass.\n'.repeat(25),
  ].join('\n\n');
  const goalName =
    'Publish the exact tree reviewed on staging even when another candidate has landed';
  await page.route('**/commands/runs', (route) =>
    route.fulfill({ json: { entries: [{ ...lane(left), instruction }] } }),
  );
  await page.route(/\/goals\?/, (route) =>
    route.fulfill({
      json: {
        entries: [{ ...fixtureGoal, name: goalName, description: 'A shorter description.' }],
      },
    }),
  );
  return { instruction, goalName };
}

test('Run frames all four empty lane states with a shared style', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  await page.route('**/commands/runs', (route) => route.fulfill({ json: { entries: [] } }));
  await page.route('**/run-executions', (route) => route.fulfill({ json: { entries: [] } }));
  await page.goto(application.url + '/run/');
  await page.getByLabel('Search goals').fill('an unmatched goal');
  const empty = [
    ['Active tasks', 'No active tasks.'],
    ['Task history', 'No matching task runs.'],
    ['Active goals', 'No active goals.'],
    ['Standing goals', 'No matching goal runs.'],
  ];
  for (const [label, message] of empty) {
    const status = page.getByRole('region', { name: label }).getByRole('status');
    await status.filter({ hasText: message }).waitFor();
    const framed = await status.evaluate((node) => {
      const css = getComputedStyle(node);
      return css.borderBlockStartStyle === 'solid' && parseFloat(css.paddingBlockStart) > 0;
    });
    assert.equal(framed, true, label);
  }
});

test('Run queues the captured goal and opens its receipt on mobile', async (t) => {
  const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const { application, page } = await browserPage(t, undefined, mobile);
  await installRuns(page);
  await goalRoutes(page);
  await page.goto(application.url + '/run/');
  const goal = page.getByRole('link', { name: fixtureGoal.id });
  await goal.waitFor();
  const submitted = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/commands'),
  );
  await page.getByRole('button', { name: 'Queue ' + fixtureGoal.id }).click();
  const { request } = (await submitted).postDataJSON();
  assert.deepEqual(request, {
    command: 'task_run',
    goal: '\n# Verified goal',
    standingGoal: fixtureGoal.id,
  });
  await openQueuedGoal(page);
  await page.getByText('Queued for a capacity provider.').waitFor();
  const events = page.getByRole('main').getByRole('heading', { name: 'Verified goal' });
  await events.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

async function openQueuedGoal(page: Page) {
  const active = page.getByRole('region', { name: 'Active goals' });
  const link = active.getByRole('link', { name: fixtureGoal.id });
  await link.waitFor();
  assert.equal(await active.getByRole('button', { name: 'Queue ' + fixtureGoal.id }).count(), 0);
  await link.click();
}

test('Run reports a terminal blocked goal without a waiting prompt', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await blockedGoalRoutes(page);
  await page.goto(application.url + '/run/');
  await chooseOption(page, 'Goal view', 'Needs attention');
  const standing = page.getByRole('region', { name: 'Standing goals' });
  await standing.getByText('Blocked', { exact: true }).waitFor();
  assert.equal(await standing.getByText('Waiting', { exact: true }).count(), 0);
  await page.getByRole('contentinfo').getByText('Blocked', { exact: true }).waitFor();
  await standing.getByRole('link', { name: fixtureGoal.id }).click();
  await page.getByText('Required candidate checks failed', { exact: true }).waitFor();
  await page.getByText('Blocked', { exact: true }).first().waitFor();
  assert.equal(await page.getByText('Awaiting answer', { exact: true }).count(), 0);
});

async function blockedGoalRoutes(page: Page) {
  const outcome = { kind: 'blocked', reason: 'Required candidate checks failed' };
  const item: Receipt = {
    ...left,
    state: 'finished',
    outcome,
    request: { command: 'task_run', goal: '# Verified goal', standingGoal: fixtureGoal.id },
  };
  await receiptRoutes(page, item);
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: frame('command', { canSubmit: true, canSubmitTask: true, receipt: item }),
    }),
  );
  await page.route('**/commands/runs', (route) =>
    route.fulfill({
      json: { entries: [{ ...lane(item), result: outcome.kind }] },
    }),
  );
  await page.route('**/run-executions/left/outcome', (route) =>
    route.fulfill({
      json: { active: false, outcome },
    }),
  );
}

test('Run keeps its desktop title together and folds completed activities and milestones live', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 1440, height: 900 },
  });
  await installRuns(page);
  const finish = await activeMilestones(page);
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );
  const log = page.getByRole('log', { name: 'Task events' });
  const complete = runDisclosure(log, 'Team Verification');
  await complete.waitFor();
  assert.equal(await complete.getAttribute('open'), '');
  finish();
  await log.getByText('Execute Checks', { exact: true }).waitFor();
  assert.equal(await complete.getAttribute('open'), null);
  await complete.locator(':scope > summary').click();
  assert.equal(await runDisclosure(complete, 'Testing').getAttribute('open'), null);
  const title = page.getByRole('heading', { name: 'Run detail', exact: true });
  await title.waitFor({ state: 'visible' });
  const lines = await title.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  });
  assert.equal(lines, 1);
});

test('Run keeps a completed activity and its parent open when a reader opened it', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  const finish = await activeMilestones(page);
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );
  const log = page.getByRole('log', { name: 'Task events' });
  const milestone = runDisclosure(log, 'Team Verification');
  const reading = runDisclosure(milestone, 'Documentation');
  await reading.locator(':scope > summary').click();
  assert.equal(await reading.getAttribute('open'), '');
  finish();
  await log.getByText('Execute Checks', { exact: true }).waitFor();
  assert.equal(await milestone.getAttribute('open'), '');
  assert.equal(await reading.getAttribute('open'), '');
  assert.equal(await runDisclosure(milestone, 'Testing').getAttribute('open'), null);
});

function runDisclosure(container: Locator, label: string) {
  return container
    .locator('details')
    .filter({ hasText: label })
    .filter({
      has: container.page().locator('summary strong').getByText(label, { exact: true }),
    })
    .first();
}

async function activeMilestones(page: Page) {
  const prior = activityFrames('team', 'documentation', 'team-verification', 2);
  const start = activityFrames('team', 'testing', 'team-verification', 5);
  const next = activityFrames('execution', 'testing', 'execute-checks', 8);
  let finished = false;
  await page.route(/\/run-executions\/left\/events(?:[?]|$)/, (route) => {
    const marker = [1, { taskExecution: { revision: project.revision } }] as const;
    const documented = [4, { nativeFinished: { activation: 'team:documentation' } }] as const;
    const complete = [7, { nativeFinished: { activation: 'team:testing' } }] as const;
    const events = [
      marker,
      ...prior,
      documented,
      ...start,
      ...(finished ? [complete, ...next] : []),
    ];
    return route.fulfill({
      contentType: 'text/event-stream',
      body:
        'retry: 50\n' +
        events
          .map(([sequence, observation]) => journalObservation(sequence, 2, 'left', observation))
          .join(''),
    });
  });
  return () => {
    finished = true;
  };
}

function activityFrames(component: string, activity: string, milestone: string, sequence: number) {
  const activation = component + ':' + activity;
  return [
    [sequence, { nativeStarted: { activation, component, activity, milestone } }],
    [
      sequence + 1,
      {
        nativeEvent: {
          activation,
          event: { item: { type: 'agent_message', text: component + ' working' } },
        },
        actor: { component, activity },
      },
    ],
  ] as const;
}

test('Run opens the captured Content and Changes and can browse the full tree', async (t) => {
  const { application, page } = await browserPage(t);
  await installRuns(page);
  await fileRoutes(page);
  await page.goto(
    new URL('/run/execution/?project=' + project.id + '&execution=left', application.url).href,
  );
  await page.getByRole('region', { name: 'Changed files' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'README.md' }).count(), 0);
  await page.getByRole('checkbox', { name: 'Show full repository' }).check();
  await page.getByRole('link', { name: 'README.md' }).waitFor();
  await page.getByRole('button', { name: /^src / }).click();
  await page.getByRole('link', { name: 'edited.ts' }).click();
  await page.getByRole('heading', { name: 'edited.ts', exact: true }).waitFor();
  await page.getByText('const updated = true;', { exact: false }).first().waitFor();
  await page.getByText('const updated = false;', { exact: false }).first().waitFor();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('log', { name: 'Task events' }).getByText('Journal for left').waitFor();
});

async function goalRoutes(page: Page) {
  const queued: Receipt = {
    ...receipt('76109a04-a99d-475f-807a-6204f208a036', 'goal'),
    execution: null,
    state: 'queued',
    request: { command: 'task_run', goal: '\n# Verified goal', standingGoal: fixtureGoal.id },
  };
  let queuedGoal = false;
  await page.route('**/commands', (route) => {
    queuedGoal = true;
    return route.fulfill({ json: queued });
  });
  await page.route('**/commands/runs', (route) =>
    route.fulfill({ json: { entries: queuedGoal ? [lane(queued)] : [] } }),
  );
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: frame('command', {
        canSubmit: true,
        canSubmitTask: true,
        receipt: queuedGoal ? queued : null,
      }),
    }),
  );
  await queuedReceiptRoute(page, queued);
  await page.route(new RegExp('/goals/' + fixtureGoal.id + '\\?'), (route) =>
    route.fulfill({ json: { content: fixtureContent, entry: fixtureGoal } }),
  );
}

async function queuedReceiptRoute(page: Page, queued: Receipt) {
  await page.route('**/commands/' + queued.id, (route) =>
    route.request().headers().accept === 'text/event-stream'
      ? route.fulfill({ contentType: 'text/event-stream', body: frame('receipt', queued) })
      : route.fulfill({ json: queued }),
  );
}

async function fileRoutes(page: Page) {
  const changed = ['src/edited.ts'];
  await page.route(/\/run-executions\/left\/files(?:\?|$)/, (route) => {
    const full = new URL(route.request().url()).searchParams.has('repository');
    return route.fulfill({ json: { paths: full ? ['README.md', ...changed] : changed, changed } });
  });
  await page.route(/\/run-executions\/left\/file\?/, (route) =>
    route.fulfill({
      json: {
        path: changed[0],
        content: 'const updated = true;',
        diff: { before: 'const updated = false;' },
      },
    }),
  );
}

async function installRuns(page: Page) {
  await responses(page);
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: frame('command', { canSubmit: true, canSubmitTask: true, receipt: right }),
    }),
  );
  await page.route('**/run-executions**', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/run-executions')
        ? { entries: [right, left].map(recorded) }
        : new URL(route.request().url()).pathname.endsWith('/files')
          ? { paths: [], changed: [] }
          : {},
    }),
  );
  await Promise.all([left, right].map((item) => receiptRoutes(page, item)));
  let stopped: string | undefined;
  await page.route('**/cancel', (route) => {
    stopped = new URL(route.request().url()).pathname.split('/').at(-2);
    return route.fulfill({ json: { ...left, version: '2', state: 'finished' } });
  });
  return { stopped: () => stopped };
}

async function receiptRoutes(page: Page, item: Receipt) {
  await page.route('**/commands/executions/' + item.execution, (route) =>
    route.fulfill({ json: item }),
  );
  await page.route('**/commands/' + item.id, (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: frame('receipt', item),
    }),
  );
  await page.route('**/run-executions/' + item.execution + '/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: journalFrames(item),
    }),
  );
}

function journalFrames(item: Receipt) {
  const records = [
    [1, 1, { taskExecution: { revision: item.revision } }],
    [2, 1, agentMessage('Progress before the Host exited')],
    [3, 1, { outcome: { kind: 'cancelled', reason: 'Hosted writer exited' } }],
    [4, 2, agentMessage('Journal for ' + item.execution)],
  ] as const;
  return records
    .map(([sequence, run, observation]) =>
      journalObservation(sequence, run, item.execution, observation),
    )
    .join('');
}

function journalObservation(
  sequence: number,
  run: number,
  taskID: string | null,
  observation: unknown,
) {
  return (
    'id: ' +
    sequence +
    '\n' +
    frame('observation', {
      sequence: String(sequence),
      run,
      taskID,
      timestamp: null,
      observation,
    })
  );
}

function agentMessage(text: string) {
  return {
    nativeEvent: { event: { item: { type: 'agent_message', text } } },
    actor: { component: 'director', activity: 'planning' },
  };
}

function receipt(id: string, execution: string): Receipt {
  return {
    id,
    request: { command: 'task_run', goal: 'Goal ' + execution },
    execution,
    revision: project.revision,
    state: 'running',
    gate: null,
    outcome: null,
    version: '1',
    parallel: true,
  };
}

function lane({ id, execution, state, request }: Receipt) {
  return {
    id,
    execution,
    state,
    instruction: request.command === 'task_run' ? request.goal : '',
    goalId: request.command === 'task_run' ? (request.standingGoal ?? null) : null,
    result: null,
  };
}

function recorded({ execution, revision }: Receipt) {
  return { execution, revision, attempt: '2', active: true, startedAt: null, updatedAt: null };
}

function frame(name: string, data: unknown) {
  return 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n';
}
