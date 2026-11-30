import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import type { Receipt } from '../../../../packages/commands/src/browser.js';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';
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
    .map(
      ([sequence, run, observation]) =>
        'id: ' +
        sequence +
        '\n' +
        frame('observation', {
          sequence: String(sequence),
          run,
          taskID: item.execution,
          timestamp: null,
          observation,
        }),
    )
    .join('');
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

function recorded({ execution, revision }: Receipt) {
  return { execution, revision, attempt: '2', active: true, startedAt: null, updatedAt: null };
}

function frame(name: string, data: unknown) {
  return 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n';
}
