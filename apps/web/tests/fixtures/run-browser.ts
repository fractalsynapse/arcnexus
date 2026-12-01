import type { Page } from 'playwright';
import type { Receipt } from '../../../../packages/commands/src/browser.js';
import { project, responses } from './plan-browser.js';

export const left = receipt('76109a01-a99d-475f-807a-6204f208a036', 'left');
export const right = receipt('76109a02-a99d-475f-807a-6204f208a036', 'right');

export async function installRuns(page: Page) {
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

export async function receiptRoutes(page: Page, item: Receipt) {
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

export function journalObservation(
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

export function receipt(id: string, execution: string): Receipt {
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

export function lane({ id, execution, state, request }: Receipt) {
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

export function frame(name: string, data: unknown) {
  return 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n';
}
