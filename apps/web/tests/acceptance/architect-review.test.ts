import assert from 'node:assert/strict';
import test from 'node:test';
import type { Locator, Page } from 'playwright';
import { observationFeed } from '../fixtures/observation-feed.js';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';
import {
  architectureReviewLabel,
  parseArchitectureDecision,
} from '../../../../packages/architecture/src/review.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

const review = { kind: 'architecture', id: 'exact-proposal', baseline: project.revision } as const;
const purpose = `**Improve activity checks.** Use commit \`${project.revision}\` for context.`;
const consequences = [
  'The existing operation settings stay the same.',
  'The retained proposal explains how the current component selects its verification checks.',
];
const receipt = {
  id: '018f36b0-a5f8-7c03-b8d5-9ae783b8ccfb',
  state: 'waiting',
  request: { command: 'architecture_update' },
  revision: project.revision,
  execution: 'architecture-review',
  gate: { id: 'review-gate', question: architectureReviewLabel, review },
  outcome: { kind: 'blocked' },
};

test('an Architect timeline loads the exact batch on demand and submits a single bound approval', async (t) => {
  const { application, page } = await browserPage(t);
  const fixture = await reviewRoutes(page);
  await page.goto(new URL('/architect/', application.url).href);
  const button = page.getByRole('button', { name: architectureReviewLabel, exact: true });
  await button.waitFor();
  assert.equal(fixture.reads(), 0);
  await button.click();
  const dialog = page.getByRole('dialog', { name: architectureReviewLabel });
  await verifyPurposeLink(dialog);
  await verifyProposalLayout(dialog);
  await verifyReviewDraft(page, dialog, button);
  await dialog.getByRole('button', { name: 'Approve batch' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(fixture.answers, [
    {
      gate: 'review-gate',
      answer: JSON.stringify({
        action: 'approve',
        id: review.id,
        baseline: review.baseline,
      }),
    },
  ]);
});

async function verifyPurposeLink(dialog: Locator) {
  const purpose = dialog.locator('.arc-md-view').first();
  await purpose.getByText('Improve activity checks.', { exact: true }).waitFor();
  const ref = purpose.getByRole('link', { name: project.revision.slice(0, 8), exact: true });
  assert.equal(
    await ref.getAttribute('href', { timeout: 3000 }),
    project.remote.replace(/\.git$/, '') + '/commit/' + project.revision,
  );
  assert.ok(!(await purpose.innerText()).includes(project.revision));
}

async function verifyReviewDraft(page: Page, dialog: Locator, trigger: Locator) {
  const feedback = dialog.getByLabel('Feedback for a revised proposal');
  await feedback.fill('Check the existing run first.');
  await verifyProposalExpansion(page, dialog);
  assert.equal(await feedback.inputValue(), 'Check the existing run first.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await trigger.click();
  assert.equal(await feedback.inputValue(), 'Check the existing run first.');
  await feedback.fill('');
}

test('Architect keeps the answered review in the timeline after recovering delivery', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 660 },
  });
  await reviewRoutes(page);
  await page.route('**/architecture-review/events', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: recoveredReview() }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  const log = page.getByRole('log');
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  await log.getByText('Delivery resumed', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
  const card = log
    .locator('details')
    .filter({ has: page.getByText('Human review', { exact: true }) });
  await card.locator('summary').waitFor();
  assert.equal(await card.getAttribute('open'), null);
  await card.locator('summary').click();
  const approval = card.getByText('Batch approved', { exact: true });
  await approval.waitFor();
  assert.equal(await approval.count(), 1);
  await log.getByRole('button', { name: 'View architecture proposal' }).click();
  const dialog = page.getByRole('dialog', { name: architectureReviewLabel });
  await dialog.getByRole('tab', { name: 'Changes (15)', exact: true }).waitFor();
  await verifyProposalExpansion(page, dialog);
  await verifyFileViews(dialog);
  assert.equal(await dialog.getByRole('button', { name: 'Approve batch' }).count(), 0);
});

async function verifyFileViews(dialog: Locator) {
  const preview = dialog.getByRole('tab', { name: 'Content', exact: true });
  assert.equal(await preview.count(), 1, 'The selected diff can be opened as a full file');
  const files = dialog.getByRole('list', { name: 'Changed files' });
  const yaml = files.getByRole('button', { name: /service-13\.yaml/ });
  await yaml.click();
  assert.equal(await dialog.getByText('preserved setting', { exact: true }).count(), 0);
  await preview.click();
  const full = dialog.getByRole('tabpanel', { name: 'Content', exact: true });
  await verifyYamlContent(full);
  assert.equal(await yaml.getAttribute('aria-pressed'), 'true');
  const markdown = files.getByRole('button', { name: /sample\.md/ });
  await markdown.click();
  await dialog.getByRole('tab', { name: 'Diff', selected: true }).waitFor();
  await verifyMarkdownContent(await openContent(dialog));
  await files.getByRole('button', { name: /record\.txt/ }).click();
  await openContent(dialog);
  assert.equal(
    await full.getByRole('textbox', { name: 'File contents' }).inputValue(),
    'Plain record',
  );
  await files.getByRole('button', { name: /removed\.yaml/ }).click();
  await openContent(dialog);
  await full.getByText(/This proposal removes the file/).waitFor();
  await full.getByText('previous definition', { exact: true }).waitFor();
  await markdown.click();
  await dialog.getByLabel(/Changes for .*sample\.md/).waitFor();
  assert.equal(await markdown.getAttribute('aria-pressed'), 'true');
}

test('a retained legacy architecture approval opens its exact proposal from Audit', async (t) => {
  const { application, page } = await browserPage(t);
  await reviewRoutes(page);
  await page.route('**/architecture-review/events', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: legacyReviewFeed() }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  await page.getByRole('tab', { name: 'Audit', exact: true }).click();
  const log = page.getByRole('log');
  await log.getByText('Human review', { exact: true }).click();
  await log.getByRole('button', { name: /View architecture proposal/ }).click();
  const dialog = page.getByRole('dialog', { name: architectureReviewLabel });
  await dialog.getByRole('tab', { name: 'Changes (15)', exact: true }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Approve batch' }).count(), 0);
});

function legacyReviewFeed() {
  const evidence = 'retained/clarification.json';
  const question = {
    question: 'Review the exact documentation settings draft',
    answer: 'approve',
    evidence,
  };
  return observationFeed([
    { clarification: question },
    {
      architectureDecision: {
        id: review.id,
        baseline: review.baseline,
        action: 'approve',
        receipt: evidence,
      },
    },
  ]);
}

async function verifyMarkdownContent(full: Locator) {
  await full.getByRole('heading', { name: 'Sample standard', exact: true }).waitFor();
  assert.equal(await full.locator('.arc-mdx-visual').getAttribute('contenteditable'), 'false');
  await full.getByText('File metadata', { exact: true }).click();
  await full.getByText('retained metadata', { exact: true }).waitFor();
}

async function verifyYamlContent(full: Locator) {
  await full.getByText('preserved setting', { exact: true }).waitFor({ timeout: 3000 });
  assert.equal(await full.getByRole('tab', { name: 'Form', exact: true }).count(), 0);
  assert.equal(await full.getByRole('button', { name: 'View source' }).count(), 1);
}

async function verifyProposalExpansion(page: Page, dialog: Locator) {
  await dialog.getByRole('tab', { name: 'Changes (15)', exact: true }).click();
  await dialog.getByRole('tab', { name: 'Diff', exact: true }).click();
  const file = dialog.getByRole('button', { name: /service-14\.yaml/ });
  const diff = dialog.getByLabel(/Changes for .*service-14\.yaml/);
  await file.click();
  const original = await dialog.boundingBox();
  await diff.waitFor();
  const expand = dialog.getByRole('button', { name: 'Expand dialog', exact: true });
  assert.equal(await expand.count(), 1, 'Proposal has the shared expansion control');
  await expand.click();
  const { width, height } = page.viewportSize()!;
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width, height });
  assert.equal(await file.getAttribute('aria-pressed'), 'true');
  await dialog.getByRole('button', { name: 'Collapse dialog', exact: true }).click();
  assert.equal((await dialog.boundingBox())!.width, original!.width);
  assert.equal(await file.getAttribute('aria-pressed'), 'true');
}

function recoveredReview() {
  const question = { question: architectureReviewLabel, review };
  const observations = [
    { clarification: question },
    { clarification: { ...question, answer: 'approve' } },
    { architectureDelivery: review.id },
    { outcome: { kind: 'failed' } },
    { message: 'Delivery resumed' },
    { outcome: { kind: 'merged' } },
  ];
  return observationFeed(observations, (index) => ({
    taskID: receipt.execution,
    run: index < 4 ? 1 : 2,
  }));
}

async function verifyProposalLayout(dialog: Locator) {
  assert.equal(await dialog.getByRole('tab', { name: 'Changes (15)', exact: true }).count(), 1);
  await verifyProposalScroll(dialog);
  await verifyRegistryTree(dialog);
  await dialog.getByRole('tab', { name: 'Consequences', exact: true }).click();
  const panel = dialog.getByRole('tabpanel', { name: 'Consequences', exact: true });
  const notes = panel.getByRole('listitem');
  assert.deepEqual(
    (await notes.allTextContents()).map((note) => note.trim()),
    consequences,
  );
  const separated = await notes.evaluateAll(([first, second]) => {
    const firstBox = first!.getBoundingClientRect();
    return second!.getBoundingClientRect().top > firstBox.bottom;
  });
  assert.ok(separated, 'Consequences have visible space between entries');
  const dividerColor = await notes
    .nth(1)
    .evaluate((element) => getComputedStyle(element).borderBlockStartColor);
  assert.equal(dividerColor, 'rgba(0, 0, 0, 0)');
}

async function verifyRegistryTree(dialog: Locator) {
  await dialog.getByRole('button', { name: 'docs/interface/registry.yaml', exact: true }).click();
  const tree = await openContent(dialog);
  await tree.getByText('contracts:', { exact: true }).click();
  await tree.getByText('[0]', { exact: true }).click();
  await tree.getByText('cli-app', { exact: true }).waitFor();
}

async function openContent(dialog: Locator) {
  await dialog.getByRole('tab', { name: 'Content', exact: true }).click();
  return dialog.getByRole('tabpanel', { name: 'Content', exact: true });
}

async function verifyCompactDiff(dialog: Locator) {
  const row = dialog.locator('.arc-numbered-diff [data-change="hunk"]').first();
  const heightInLines = await row.evaluate(
    (element) =>
      element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight),
  );
  assert.ok(heightInLines < 2, `One diff header spans ${heightInLines} lines`);
}

async function verifyProposalScroll(dialog: Locator) {
  assert.equal(
    await dialog.getByRole('tab', { name: 'Diff', exact: true }).getAttribute('aria-selected'),
    'true',
  );
  await verifyCompactDiff(dialog);
  const tabs = dialog.getByRole('tablist', { name: 'Architecture proposal' });
  assert.equal(await tabs.evaluate((node) => getComputedStyle(node).borderBlockEndStyle), 'solid');
  const files = dialog.getByRole('list', { name: 'Changed files' });
  await files.getByRole('button', { name: /service-14\.yaml/ }).click();
  const longDiff = dialog.getByLabel(/Changes for .*service-14\.yaml/);
  for (const pane of [files, longDiff]) {
    assert.equal(await pane.evaluate((node) => node.scrollHeight > node.clientHeight), false);
  }
  assert.ok(
    await dialog
      .locator('.arc-dialog-body')
      .evaluate((node) => node.scrollHeight > node.clientHeight),
  );
}

test('editing the exact proposal sends file drafts through revision review', async (t) => {
  const { application, page } = await browserPage(t);
  const fixture = await reviewRoutes(page);
  await page.goto(new URL('/architect/', application.url).href);
  const trigger = page
    .getByRole('log')
    .getByRole('button', { name: architectureReviewLabel, exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: architectureReviewLabel });
  const file = dialog.getByRole('button', { name: /service-13\.yaml/ });
  await file.click();
  await verifyYamlContent(await openContent(dialog));
  const summary = await editYamlSummary(dialog);
  assert.equal(await summary.getAttribute('readonly'), null);
  await summary.fill('Operator draft');
  await dialog.getByRole('tab', { name: 'Diff', exact: true }).click();
  await dialog
    .getByLabel(/Changes for .*service-13\.yaml/)
    .getByText(/Operator draft/)
    .waitFor();
  assert.ok(await dialog.getByRole('button', { name: 'Approve batch' }).isDisabled());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await trigger.click();
  await file.click();
  assert.equal(await (await editYamlSummary(dialog)).inputValue(), 'Operator draft');
  await dialog.getByRole('button', { name: 'Request changes', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  verifyEditedDecision(fixture.answers);
});

async function editYamlSummary(dialog: Locator) {
  const content = await openContent(dialog);
  await content.getByRole('checkbox', { name: 'Edit', exact: true }).check();
  return dialog.getByRole('textbox', { name: 'Summary', exact: true });
}

function verifyEditedDecision(answers: unknown[]) {
  assert.equal(answers.length, 1);
  const { answer, gate } = answers[0] as { answer: string; gate: string };
  assert.equal(gate, receipt.gate.id);
  const decision = parseArchitectureDecision(answer, review);
  assert.equal(decision.action, 'revise');
  assert.match(decision.feedback, /service-13\.yaml/);
  assert.match(decision.feedback, /summary: Operator draft/);
}

async function reviewRoutes(page: Page) {
  await responses(page);
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: command\ndata: ' + JSON.stringify({ receipt, canSubmit: true }) + '\n\n',
    }),
  );
  await page.route('**/architect-executions', (route) =>
    route.fulfill({
      json: {
        entries: [{ execution: receipt.execution, revision: project.revision, active: false }],
      },
    }),
  );
  await page.route('**/architecture-review/events', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body:
        'id: 1\nevent: observation\ndata: ' +
        JSON.stringify({
          sequence: '1',
          timestamp: null,
          observation: { clarification: { question: architectureReviewLabel, review } },
        }) +
        '\n\n',
    }),
  );
  return proposalRoutes(page);
}

async function proposalRoutes(page: Page) {
  let reads = 0;
  const answers: unknown[] = [];
  await page.route('**/architecture-review/proposal?*', (route) => {
    reads++;
    assert.equal(new URL(route.request().url()).searchParams.get('proposal'), review.id);
    return route.fulfill({
      json: {
        id: review.id,
        baseline: review.baseline,
        purpose,
        consequences,
        implementation: [],
        files: proposalFiles,
      },
    });
  });
  await page.route('**/commands/*/answer', (route) => {
    answers.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { ...receipt, state: 'queued', gate: null } });
  });
  return { reads: () => reads, answers };
}

const retainedSettings =
  '\nkind: plugin\npurpose: Document settings\nowns: []\nactivities: {}\nnetwork: false\nsummary: preserved setting\n';

const registryDraft = {
  path: 'docs/interface/registry.yaml',
  before: 'contracts: []\n',
  content: 'contracts:\n  - id: demo\n    owner: cli-app\n',
};

const proposalFiles = [
  ...Array.from({ length: 9 }, (_, index) => ({
    path: `.arc/architecture/components/service-${index}.yaml`,
    before: 'id: old',
    content: 'id: new',
  })),
  registryDraft,
  { path: '.arc/architecture/record.txt', before: null, content: 'Plain record' },
  {
    path: '.arc/architecture/components/removed.yaml',
    before: 'purpose: previous definition',
    content: null,
  },
  {
    path: '.arc/architecture/standards/sample.md',
    before: null,
    content: '---\nnotes: retained metadata\n---\n\n# Sample standard\n\n**Read this proposal.**',
  },
  {
    path: '.arc/architecture/components/service-13.yaml',
    before: '# Before\nid: service-13' + retainedSettings,
    content: '# Proposed\nid: service-13' + retainedSettings,
  },
  {
    path: '.arc/architecture/components/service-14.yaml',
    before: 'id: old',
    content: 'id: new\nitems:\n' + '  - value\n'.repeat(40),
  },
];
