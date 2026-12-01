import type { Page, Route } from 'playwright';
import type { ObjectiveReview } from '../../../../packages/planner/src/objective-review.js';
import type { Receipt } from '../../../../packages/commands/src/browser.js';
import { plannerActivity, project, responses } from './plan-browser.js';

export const questionPath =
  'packages/execution/' + 'candidate/'.repeat(30) + 'verification.test.ts';
export const fixtureCommit = 'c'.repeat(64);
export const artifactDigest = 'd'.repeat(64);
const clarificationQuestion = [
  'Approve this proposed change?',
  '',
  '- Use the captured inputs.',
  '- Keep the native check unchanged.',
  `- Checkpoint: \`${fixtureCommit}\` and artifact SHA-256 \`${artifactDigest}\`.`,
  '',
  '| Evidence | Path |',
  '| --- | --- |',
  `| Native test | \`${questionPath}\` |`,
  '',
  '```text',
  questionPath,
  '```',
].join('\n');

/** Drive the same command and timeline APIs used by a hosted Plan. */
export async function commandResponses(
  page: Page,
  review?: ObjectiveReview,
  details?: NonNullable<Receipt['gate']>['details'],
) {
  await responses(page);
  const requests: { body: unknown; receipt: string }[] = [];
  const receipt = waitingReceipt(review, details);
  await commandStreamFixture(page);
  await commandTimeline(page, receipt, requests);
  await page.route('**/commands', (route) => {
    const body = route.request().postDataJSON() as { id: string };
    receipt.id = body.id;
    requests.push({ body, receipt: body.id });
    return route.fulfill({ json: receipt, status: 202 });
  });
  await page.route('**/commands/*/{answer,cancel}', (route) =>
    commandActionResponse(route, receipt, requests),
  );
  return requests;
}

/** Keep both ordinary and typed questions bound to the exact waiting receipt. */
function waitingReceipt(
  review?: ObjectiveReview,
  details?: NonNullable<Receipt['gate']>['details'],
): Receipt {
  return {
    id: '38882637-979e-4702-a8c7-186d1aa066e8',
    request: { command: 'task_plan' },
    revision: project.revision,
    execution: 'retained-plan',
    state: 'waiting',
    gate: {
      id: 'exact-gate',
      question: review ? 'Review objective recommendations' : clarificationQuestion,
      review,
      ...(details && { details }),
    },
    outcome: null,
  };
}

async function commandTimeline(page: Page, receipt: Receipt, requests: { body: unknown }[]) {
  const execution = receipt.execution;
  await page.route('**/plan-executions', (route) =>
    route.fulfill({
      json: { entries: [{ execution, revision: receipt.revision, active: false }] },
    }),
  );
  await page.route('**/plan-executions/retained-plan/events', (route) => {
    const { question, review } = receipt.gate!;
    const observations = review
      ? [
          { phase: 'planning', message: 'Reading project docs' },
          { clarification: { question, review } },
          { phase: 'question', message: 'Objective recommendations are ready for review' },
          { outcome: { kind: 'blocked', reason: 'Review objective recommendations.' } },
        ]
      : clarificationObservations(question, requests);
    return route.fulfill({
      contentType: 'text/event-stream',
      body: observations.map(commandFrame).join(''),
    });
  });
}

function clarificationObservations(question: string, requests: { body: unknown }[]) {
  return [
    {
      actor: plannerActivity,
      nativeEvent: {
        event: {
          item: { type: 'agent_message', text: '**Preparing checks.**\nWaiting for your input.' },
        },
      },
    },
    { clarification: { question } },
    { phase: 'question', message: question },
    { outcome: { kind: 'blocked', reason: question } },
    ...requests.flatMap(({ body }) =>
      typeof body === 'object' && body && 'answer' in body && typeof body.answer === 'string'
        ? [{ clarification: { question, answer: body.answer } }]
        : [],
    ),
  ];
}

function commandFrame(observation: object, index: number) {
  const frame = { sequence: String(index + 1), timestamp: null, observation };
  return `id: ${frame.sequence}\nevent: observation\ndata: ${JSON.stringify(frame)}\n\n`;
}

async function commandStreamFixture(page: Page) {
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: command\ndata: {"canSubmit":true,"receipt":null}\n\n',
    }),
  );
}

function commandActionResponse(
  route: Route,
  receipt: Receipt,
  requests: { body: unknown; receipt: string }[],
) {
  const [, id, action] = new URL(route.request().url()).pathname.split('/').slice(-3);
  const cancel = action === 'cancel';
  requests.push({ body: cancel ? action : route.request().postDataJSON(), receipt: id! });
  const result = cancel
    ? { state: 'finished', outcome: { kind: 'cancelled' } }
    : { state: 'queued' };
  return route.fulfill({ json: { ...receipt, ...result, gate: null }, status: 202 });
}
