import { component, flowFixture, dependencyDraft } from '../fixtures/component-flow.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Page } from 'playwright';
import { parse, stringify } from 'yaml';
import { chooseOption } from '../fixtures/browser-select.js';
import { browserPage, project, responses } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

const entry = { id: 'engineer', path: '.arc/architecture/roles/engineer.yaml' };
const source = '# Review fixture\nid: engineer\npurpose: Review changes\n';

const componentSource = `# Component review fixture
id: service
kind:   plugin
summary: Sample component
purpose: Describes one service.
objectives:
  - measure: Keep the catalog current.
constraints:
  - failure: Exposes another project's data.
owns: [packages/service] # Scope comment
activities:
  implementation:
    role: engineer
    profile: gpt-sol
    instructions: [Keep behavior stable., Verify every change.]
    environment: host
    shell: {commands: [ls], include: [inspection]}
    data: {resources: [activities]}
    standards: [readable-typescript]
    verification: [npm test]
  review:
    role: reviewer
    profile: gpt-sol
    instructions: []
    environment: host
    shell: {}
    data: {resources: []}
    verification: []
    standards: []
`;

test('the component form exposes structured guidance and one focused activity at a time on mobile', async (t) => {
  const { application, page } = await browserPage(t, undefined, {
    viewport: { width: 425, height: 620 },
  });
  await responses(page);
  const path = await fileRoute(page, 'components', component, componentSource);
  await bindingReferences(page);
  await page.goto(new URL(path, application.url).href);
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await verifyGuidance(page);
  await verifyActivitySections(page);
  await page.getByRole('tab', { name: 'Raw', exact: true }).click();
  const raw = await page.getByRole('textbox', { name: 'Raw YAML' }).innerText();
  assert.match(raw, /# Component review fixture/);
  assert.match(raw, /kind: {3}plugin/);
  assert.match(raw, /# Scope comment/);
  assert.match(raw, /measure: Keep the catalog validated\./);
  assert.match(raw, /failure: Cross-project data is exposed\./);
  assert.match(raw, /packages\/updated-service/);
  assert.doesNotMatch(raw, /packages\/service/);
  assert.match(raw, /role: maintainer/);
  assert.deepEqual(parse(raw).activities.implementation.shell, {
    commands: ['rg'],
    include: ['inspection'],
  });
  assert.equal(
    parse(raw).activities.implementation.instructions,
    'Keep behavior stable.\n\nReview verification results.',
  );
});

test('historical component instructions remain readable in the shared YAML viewer', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const path = await fileRoute(page, 'components', component, componentSource);
  const historical = 'e'.repeat(40);
  await page.goto(new URL(path.replace(project.revision, historical), application.url).href);
  for (const key of ['activities', 'implementation', 'instructions'])
    await page
      .locator('summary')
      .filter({ hasText: new RegExp('^' + key + ':') })
      .click();
  assert.equal(await page.getByRole('checkbox', { name: 'Edit' }).isEnabled(), false);
  await page.getByText('Keep behavior stable.', { exact: true }).waitFor();
  await page.getByText('Verify every change.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Participation' }).count(), 0);
});

async function saveComponent(
  t: TestContext,
  componentDraft: unknown,
  edit: (page: Page) => Promise<void>,
) {
  const { application, page } = await browserPage(t);
  await responses(page);
  const path = await fileRoute(page, 'components', component, stringify(componentDraft));
  const submissions = await draftRoutes(page);
  await page.goto(new URL(path, application.url).href);
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await edit(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL('**/architect/');
  assert.equal(submissions.length, 1);
  const { draft } = submissions[0] as { draft: { content: string } };
  return parse(draft.content);
}

test('a component saves its ordered and requested activities with exact IDs and Markdown instructions', async (t) => {
  const saved = await saveComponent(t, flowFixture(), editActivityFlow);
  assert.deepEqual(saved.activityFlow, {
    sequence: ['index-audit', 'review'],
    requested: ['research', 'dependency-survey'],
  });
  assert.equal(saved.activities['index-audit'].instructions, '## Audit\n\nKeep the exact IDs.');
  assert.equal(saved.activities['dependency-survey'].purpose, 'Describe upstream dependencies.');
  assert.equal(Object.hasOwn(saved.activities, 'project-planning'), true);
});

async function editActivityFlow(page: Page) {
  const sequence = page.getByRole('list', { name: 'Milestone sequence' });
  await sequence.locator('summary').filter({ hasText: 'Index Audit' }).waitFor();
  await page.getByRole('button', { name: 'Reorder Milestone sequence item 2' }).press('ArrowUp');
  await page
    .getByRole('list', { name: 'Project-selected activities' })
    .locator('summary')
    .filter({ hasText: 'Dependency Survey' })
    .click();
  await chooseOption(page, 'Participation', 'Requested activities');
  const requested = page.getByRole('list', { name: 'Requested activities' });
  await requested.locator('summary').filter({ hasText: 'Dependency Survey' }).click();
  assert.equal(await requested.getByRole('button', { name: /Reorder/ }).count(), 0);
  await page
    .getByRole('alert')
    .getByText(/activities\.dependency-survey\.purpose/)
    .waitFor();
  await page.getByLabel('Purpose of requested activity').fill('Describe upstream dependencies.');
}

async function verifyGuidance(page: Page) {
  for (const [tab, entry, content] of [
    ['Objectives', 'objective', 'Keep the catalog validated.'],
    ['Constraints', 'constraint', 'Cross-project data is exposed.'],
    ['Ownership', 'owned path', 'packages/updated-service'],
  ]) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    const add = page.getByRole('button', { name: 'Add ' + entry, exact: true });
    assert.equal(await add.count(), 1);
    await add.click();
    await page.getByLabel(tab + ' item 2', { exact: true }).fill(content!);
    await page.getByRole('button', { name: 'Remove ' + tab + ' item 1', exact: true }).click();
    assert.equal(await page.getByLabel(tab + ' item 1', { exact: true }).inputValue(), content);
  }
}

async function verifyActivitySections(page: Page) {
  const activity = page.locator('summary').filter({ hasText: 'Implementation' });
  await activity.getByText('Show', { exact: true }).click();
  await page.getByLabel('Role', { exact: true }).fill('maintainer');
  await verifyInstructions(page);
  await verifyBindings(page);
  await page
    .locator('summary')
    .filter({ hasText: 'Review' })
    .getByText('Show', { exact: true })
    .click();
  await activity.getByText('Show', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Role', { exact: true }).inputValue(), 'reviewer');
}

async function verifyInstructions(page: Page) {
  const expand = page.getByRole('button', { name: 'Expand Instructions', exact: true });
  assert.ok(await expand.evaluate((element) => !!element.closest('.arc-disclosure-frame')));
  await expand.click();
  const fullscreen = page.getByRole('dialog', { name: 'Expand Instructions', exact: true });
  await fullscreen.getByText('Verify every change.', { exact: true }).waitFor();
  await fullscreen.getByRole('button', { name: 'Raw', exact: true }).click();
  await fullscreen
    .locator('.cm-content')
    .fill('Keep behavior stable.\n\nReview verification results.');
  await fullscreen.getByRole('button', { name: 'Close', exact: true }).click();
  await page
    .locator('summary')
    .filter({ hasText: 'Instructions' })
    .getByText('Show', { exact: true })
    .click();
  assert.match(
    await page.locator('.arc-disclosure-body .cm-content').innerText(),
    /Review verification results/,
  );
}

async function verifyBindings(page: Page) {
  await page.getByRole('tab', { name: 'Bindings', exact: true }).click();
  for (const [label, value] of [
    ['Environment', 'host'],
    ['Commands item 1', 'ls'],
    ['Groups item 1', 'inspection'],
    ['Relations item 1', 'activities'],
  ] as const) {
    const field = page.getByLabel(label, { exact: true });
    assert.equal(await field.count(), 1, label);
    assert.equal(await field.inputValue(), value);
  }
  await page.getByLabel('Commands item 1', { exact: true }).fill('rg');
  for (const [id, text] of purposes) {
    const title = 'Purpose of ' + id;
    await page.getByRole('button', { name: title, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await dialog.getByText(text, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  }
}

const purposes = [['readable-typescript', 'Keep TypeScript readable.']] as const;

async function bindingReferences(page: Page) {
  for (const [id, description] of purposes) {
    const family = 'standards';
    await fileRoute(
      page,
      family,
      { id, path: '.arc/architecture/' + family + '/' + id + '.yaml', description },
      'id: ' + id,
    );
  }
}

test('Architect File uses the shared heading and keeps one YAML draft in Form, Raw and Changes', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  await roleRoute(page);
  await page.route('**/architect-executions', (route) => route.fulfill({ json: { entries: [] } }));
  await page.route('**/roles?*', (route) =>
    route.fulfill({ json: { revision: project.revision, entries: [entry] } }),
  );
  await page.goto(new URL('/architect/', application.url).href);
  await chooseOption(page, 'File type', 'Roles');
  const file = page.getByRole('link', { name: 'engineer', exact: true });
  assert.equal(
    await file.getAttribute('href'),
    '/architect/files/roles/engineer/?project=' + project.id,
  );
  await file.click();
  await page.getByRole('heading', { name: 'engineer', exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'File revision' }).waitFor();
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await page.getByRole('textbox', { name: 'Purpose', exact: true }).fill('Inspect changes');
  await page.getByRole('tab', { name: 'Raw', exact: true }).click();
  const raw = await page.getByRole('textbox', { name: 'Raw YAML' }).textContent();
  assert.match(raw ?? '', /# Review fixture/);
  assert.match(raw ?? '', /purpose: Inspect changes/);
  await page
    .getByLabel('Changes for ' + entry.path)
    .getByText(/purpose: Inspect changes/)
    .waitFor();
});

test('saving an architecture file queues its exact YAML for Architect review', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const path = await roleRoute(page);
  const submissions = await draftRoutes(page);
  await page.goto(new URL(path, application.url).href);
  assert.equal(
    await page.getByRole('combobox', { name: 'Operation', exact: true }).innerText(),
    'Architect',
  );
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await page.getByRole('textbox', { name: 'Purpose', exact: true }).fill('Inspect changes');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL('**/architect/');
  assert.deepEqual(submissions, [
    {
      command: 'architecture_update',
      draft: {
        family: 'roles',
        id: entry.id,
        revision: project.revision,
        content: source.replace('purpose: Review changes', 'purpose: Inspect changes'),
      },
    },
  ]);
});

test('a completed Architect file save does not redirect a newer workspace', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const path = await roleRoute(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await draftRoutes(page, pending);
  await page.goto(new URL(path, application.url).href);
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await page.getByRole('textbox', { name: 'Purpose', exact: true }).fill('Inspect changes');
  const submitted = page.waitForRequest('**/commands');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await submitted;
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('link', { name: 'Plan' })
    .click();
  release();
  await page.getByRole('button', { name: 'Stop Architect', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/plan/');
});

test('a standard opens its linked Markdown in the shared file editor', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const { id, path, source } = await linkedStandardRoutes(page);
  const submissions = await draftRoutes(page);
  await page.goto(new URL(path, application.url).href);
  await page.getByRole('link', { name: 'Open linked Markdown' }).click();
  await page.getByRole('heading', { name: 'Existing standard', exact: true }).waitFor();
  assert(!(await page.getByText('topic: services').count()));
  await page.getByRole('checkbox', { name: 'Edit' }).check();
  await page.getByRole('button', { name: 'Raw', exact: true }).click();
  await page.locator('.cm-content').fill('# Edited standard\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL('**/architect/');
  assert.deepEqual(submissions, [
    {
      command: 'architecture_update',
      draft: {
        family: 'standards',
        id,
        revision: project.revision,
        document: true,
        content: source.replace('# Existing standard', '# Edited standard'),
      },
    },
  ]);
});

test('a linked historical document returns to the same read-only standard definition', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const { id, path } = await linkedStandardRoutes(page);
  const earlier = 'e'.repeat(40);
  await page.route('**/standards/' + id + '?*fileRevision=' + earlier, (route) =>
    route.fulfill({
      json: {
        entry: { id, path: 'standards/service-standard.yaml', document: 'docs/retired.md' },
        revision: project.revision,
        content: 'id: ' + id + '\ndocument: docs/retired.md\n',
      },
    }),
  );
  const pinned = '&definitionRevision=' + earlier;
  await page.goto(new URL(path + '&view=document' + pinned, application.url).href);
  const definition = page.getByRole('link', { name: 'Standard definition', exact: true });
  assert.equal(await definition.getAttribute('href'), path + pinned);
  await definition.click();
  await page.getByText('docs/retired.md', { exact: true }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Edit' }).isEnabled(), false);
  const document = page.getByRole('link', { name: 'Open linked Markdown' });
  assert.equal(await document.getAttribute('href'), path + '&view=document' + pinned);
});

test('a recorded capture opens linked prose from that capture even when the YAML last changed earlier', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  const { id, path } = await linkedStandardRoutes(page);
  const captured = 'd'.repeat(40);
  await page.route('**/standards/' + id + '/revisions?revision=' + captured, (route) =>
    route.fulfill({
      json: { revisions: [{ revision: 'e'.repeat(40), updated: '2026-11-27T18:00:00Z' }] },
    }),
  );
  const pinned = path.replace(project.revision, captured);
  await page.goto(new URL(pinned, application.url).href);
  const link = page.getByRole('link', { name: 'Open linked Markdown' });
  assert.equal(await link.getAttribute('href'), pinned + '&view=document');
});

async function linkedStandardRoutes(page: Page) {
  const id = 'service-standard';
  const document = 'docs/service-standard.md';
  const source = '---\ntopic: services\n---\n# Existing standard\n';
  const path = await fileRoute(
    page,
    'standards',
    { id, path: '.arc/architecture/standards/' + id + '.yaml', document },
    'id: ' + id + '\ndocument: ' + document + '\n',
  );
  await fileRoute(page, 'standard-documents', { id, path: document, editable: true }, source);
  return { id, path, source };
}

async function roleRoute(page: Page) {
  return fileRoute(page, 'roles', entry, source);
}

async function fileRoute(
  page: Page,
  family: string,
  entry: { id: string; path: string; description?: string; document?: string; editable?: boolean },
  content: string,
) {
  await page.route('**/' + family + '/' + entry.id + '?*', (route) =>
    route.fulfill({ json: { revision: project.revision, entry, content } }),
  );
  const path =
    '/architect/files/' +
    family +
    '/' +
    entry.id +
    '/?' +
    new URLSearchParams({
      project: project.id,
      revision: project.revision,
    });
  return path;
}

async function draftRoutes(page: Page, pending?: Promise<void>) {
  const requests: unknown[] = [];
  await page.route('**/commands/current', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: command\ndata: {"canSubmit":true,"receipt":null}\n\n',
    }),
  );
  await page.route('**/commands', async (route) => {
    const body = route.request().postDataJSON() as { id: string; request: unknown };
    requests.push(body.request);
    if (pending) await pending;
    return route.fulfill({
      status: 202,
      json: {
        ...body,
        state: 'queued',
        revision: project.revision,
        execution: null,
        gate: null,
        outcome: null,
      },
    });
  });
  return requests;
}

test('component dependencies and named sequences share the Form and Raw draft', async (t) => {
  const { draft, requires } = dependencyDraft();
  const raw = await saveComponent(t, draft, async (page) => {
    await page.getByRole('tab', { name: 'Validation', exact: true }).click();
    await page.getByLabel('Validation item 1', { exact: true }).fill('shipping');
    await page.getByLabel('Narrow activities item 1', { exact: true }).fill('index-audit');
    await page.locator('summary').filter({ hasText: 'Review' }).click();
    await page.getByRole('tab', { name: 'Bindings', exact: true }).click();
    await page.getByLabel('Observed services item 1', { exact: true }).fill('archive');
    await page.getByRole('tab', { name: 'Raw', exact: true }).click();
  });
  assert.deepEqual(raw.dependencies, { requires, validation: ['shipping'] });
  assert.deepEqual(raw.activityFlow.sequences.narrow.sequence, ['index-audit', 'review']);
  assert.deepEqual(raw.activities.review.service, { observe: ['archive'] });
});
