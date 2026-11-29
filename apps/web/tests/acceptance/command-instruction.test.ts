import assert from 'node:assert/strict';
import test from 'node:test';
import { browserPage } from '../fixtures/plan-browser.js';

export const suite = { owner: 'web-app', level: 'acceptance', tags: ['browser'] } as const;

test('the instruction grows for wrapped and multiline text and shrinks when cleared', async (t) => {
  const { page, application } = await browserPage(t, undefined, {
    viewport: { width: 1280, height: 850 },
  });
  await page.goto(application.url);
  const instruction = page.getByRole('textbox', { name: 'Instruction optional' });
  const size = () =>
    instruction.evaluate((field) => ({ visible: field.clientHeight, text: field.scrollHeight }));
  const empty = await size();
  await instruction.fill(
    'Check the recorded acceptance and capture the results. '.repeat(8) +
      '\n\nKeep the baseline evidence.',
  );
  const desktop = await size();
  assert.ok(desktop.visible > empty.visible);
  assert.equal(desktop.visible, desktop.text);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole('button', { name: 'Expand command panel', exact: true }).click();
  await page.waitForFunction(
    (height) => document.querySelector('.arc-instruction textarea')!.clientHeight > height,
    desktop.visible,
  );
  const mobile = await size();
  assert.equal(mobile.visible, mobile.text);
  await instruction.fill('');
  assert.ok((await size()).visible < mobile.visible);
});

test('a command panel taller than the viewport stays reachable from the page', async (t) => {
  const { page, application } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 660 },
  });
  await page.goto(application.url);
  await page.getByRole('button', { name: 'Expand command panel', exact: true }).click();
  const panel = page.getByRole('contentinfo', { name: 'Command controls' });
  const instruction = panel.getByRole('textbox', { name: 'Instruction optional' });
  const inFlow = panel.and(page.locator('[data-in-flow]'));
  const position = () => panel.evaluate((footer) => getComputedStyle(footer).position);
  await instruction.fill('Keep all of the acceptance evidence visible.\n'.repeat(80));
  await inFlow.waitFor({ state: 'attached' });
  assert.equal(await position(), 'relative');
  assert.equal(
    await instruction.evaluate((field) => field.clientHeight === field.scrollHeight),
    true,
  );
  await instruction.fill('');
  await inFlow.waitFor({ state: 'detached' });
  assert.equal(await position(), 'sticky');
});
