import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page, Route } from 'playwright';
import { chooseOption, openSelect } from '../fixtures/browser-select.js';
import { browserPage, fixtureGoal, project, responses } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;
const latest = 'c'.repeat(40);
const captured = 'b'.repeat(40);
const delivered = 'd'.repeat(40);

const families = {
  plan: ['Goals', 'Objectives'],
  architect: ['Components', 'Operations', 'Roles', 'Standards', 'Execution profiles'],
} as const;
const resources = new Set(
  Object.values(families)
    .flat()
    .map((name) => name.toLowerCase().replace(' ', '-')),
);

test('latest Plan and Architect explorers open editable current files for every file type', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  await page.route('**/api/projects/' + project.id + '**', revisionData);
  for (const [phase, types] of Object.entries(families)) {
    for (const type of types) {
      await page.goto(new URL('/' + phase + '/', application.url).href);
      await chooseOption(page, 'File type', type);
      await page.getByRole('link', { name: 'current-file', exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.has('revision'), false);
      await verifyCommonFilePanels(page);
      await page.getByRole('checkbox', { name: 'Edit', exact: true }).check();
      assert.equal(await page.getByLabel('File revision').textContent(), 'Latest revision');
    }
  }
});

async function verifyCommonFilePanels(page: Page) {
  const information = page.getByRole('region', { name: 'File information' });
  await information
    .locator('dt')
    .filter({ hasText: /^Name$/ })
    .waitFor();
  assert.equal(await information.getByRole('textbox', { name: 'Name' }).count(), 0);
  await page.getByRole('region', { name: 'Content', exact: true }).waitFor();
  const changes = page.getByRole('region', { name: 'Changes', exact: true });
  await changes.getByLabel('Changes for current-file.md').waitFor();
}

test('historical explorers retain exact links and keep deleted files read-only', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  await page.route('**/api/projects/' + project.id + '**', revisionData);
  await page.goto(new URL('/plan/', application.url).href);
  await chooseOption(page, 'Plan run', 'Run 1');
  await page.getByRole('link', { name: 'historical-file', exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('revision'), captured);
  await page.getByText('Historical file', { exact: true }).last().waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Edit', exact: true }).isDisabled(), true);
  const menu = await openSelect(page, 'File revision');
  assert.equal(await menu.getByRole('option', { name: /Latest revision/ }).count(), 0);
});

test('a historical Architect run opens its delivered snapshot', async (t) => {
  const { application, page } = await browserPage(t);
  await responses(page);
  await page.route('**/api/projects/' + project.id + '**', revisionData);
  await page.goto(new URL('/architect/', application.url).href);
  await chooseOption(page, 'Architect run', 'Run 1');
  await page.getByRole('link', { name: 'delivered-file', exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('revision'), delivered);
  await page.getByRole('heading', { name: 'delivered-file', exact: true }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Edit', exact: true }).isDisabled(), true);
});

test('a mobile Plan explorer expands real directories and search reveals nested results', async (t) => {
  const { application, page } = await browserPage(t);
  await page.setViewportSize({ width: 360, height: 820 });
  await responses(page);
  await page.route('**/api/projects/' + project.id + '/goals?**', nestedFile);
  await page.goto(new URL('/plan/', application.url).href);
  await page.getByText('guides/goals', { exact: true }).waitFor();
  const folder = page.getByText('architecture', { exact: true });
  await folder.click();
  await page.getByText('adoption', { exact: true }).click();
  await page.getByRole('link', { name: 'nested-goal', exact: true }).waitFor();
  await folder.click();
  assert.equal(await page.getByRole('link', { name: 'nested-goal', exact: true }).count(), 0);
  await page.getByRole('searchbox', { name: 'Search' }).fill('nested');
  await page.getByRole('link', { name: 'nested-goal', exact: true }).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('searchbox', { name: 'Search' }).fill('missing');
  await page.getByText('No files match these filters.', { exact: true }).waitFor();
  await page.getByText('guides/goals', { exact: true }).waitFor();
});

function nestedFile(route: Route) {
  const entry = {
    ...fixtureGoal,
    id: 'nested-goal',
    path: 'guides/goals/architecture/adoption/nested-goal.md',
    category: 'architecture/adoption',
    name: 'Nested goal',
  };
  const search = new URL(route.request().url()).searchParams.get('search');
  return route.fulfill({
    json: { revision: latest, root: 'guides/goals', entries: search === 'missing' ? [] : [entry] },
  });
}

function revisionData(route: Route) {
  const { pathname, searchParams } = new URL(route.request().url());
  const scoped = pathname.split('/').slice(4);
  const [resource, id, action] = scoped;
  if (!resource && route.request().method() === 'PATCH') {
    assert.equal(route.request().headers()['if-match'], '"' + project.revision + '"');
    return route.fulfill({ json: { ...project, revision: latest } });
  }
  if (resource?.endsWith('-executions') && !id)
    return route.fulfill({ json: { entries: ['newest', 'oldest'].map(execution) } });
  if (resource === 'architect-executions' && id === 'oldest' && action === 'outcome')
    return route.fulfill({
      json: { active: false, outcome: { kind: 'merged', commit: delivered } },
    });
  if (!resource || !resources.has(resource)) return route.fallback();
  return revisionFile(route, searchParams.get('revision'), id, action);
}

function revisionFile(route: Route, revision: string | null, id?: string, action?: string) {
  const filename =
    revision === latest
      ? 'current-file'
      : revision === delivered
        ? 'delivered-file'
        : 'historical-file';
  const entry = {
    ...fixtureGoal,
    id: filename,
    path: filename + '.md',
  };
  if (!id) return route.fulfill({ json: { revision, entries: [entry] } });
  if (id !== entry.id) return route.fulfill({ status: 409, json: {} });
  if (action === 'revisions') return route.fulfill({ json: { revisions: [] } });
  if (action === 'changes')
    return route.fulfill({ json: { path: entry.path, before: '', after: '# File' } });
  return route.fulfill({
    json: { revision, entry, content: '# Historical file' },
  });
}

function execution(execution: string) {
  return { execution, revision: captured, active: false, startedAt: null, updatedAt: null };
}
