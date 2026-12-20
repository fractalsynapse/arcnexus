import assert from 'node:assert/strict';
import test from 'node:test';
import { commandResponses } from '../fixtures/plan-command.js';
import { browserPage, selectProject } from '../fixtures/plan-browser.js';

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

test('long instructions keep the sticky panel within three quarters of the viewport', async (t) => {
  const { page, application } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 660 },
  });
  await page.goto(application.url);
  await page.getByRole('button', { name: 'Expand command panel', exact: true }).click();
  const panel = page.getByRole('contentinfo', { name: 'Command controls' });
  const instruction = panel.getByRole('textbox', { name: 'Instruction optional' });
  await instruction.fill('Keep all of the acceptance evidence visible.\n'.repeat(80));
  assert.ok(
    await panel.evaluate((footer) => footer.getBoundingClientRect().height <= innerHeight * 0.75),
  );
  assert.equal(await panel.evaluate((footer) => getComputedStyle(footer).position), 'sticky');
  assert.ok(await instruction.evaluate((field) => field.clientHeight < field.scrollHeight));
  const send = panel.getByRole('button', { name: 'Send', exact: true });
  assert.ok(await send.evaluate((button) => button.getBoundingClientRect().top >= 0));
  await instruction.fill('');
  assert.ok(await instruction.evaluate((field) => field.clientHeight === field.scrollHeight));
});

test('the dock fits the visible viewport when it shrinks independently of the page', async (t) => {
  const { page, application } = await browserPage(t, undefined, {
    viewport: { width: 390, height: 660 },
    isMobile: true,
    hasTouch: true,
  });
  await page.goto(application.url);
  await page.getByRole('button', { name: 'Expand command panel', exact: true }).click();
  const panel = page.getByRole('contentinfo', { name: 'Command controls' });
  await panel
    .getByRole('textbox', { name: 'Instruction optional' })
    .fill('Keep the evidence.\n'.repeat(80));
  const browser = await page.context().newCDPSession(page);
  await browser.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport!.height < innerHeight);
  const { height, bottom, visibleHeight, visibleBottom } = await panel.evaluate((footer) => {
    const { height, bottom } = footer.getBoundingClientRect();
    const viewport = visualViewport!;
    return {
      height,
      bottom,
      visibleHeight: viewport.height,
      visibleBottom: viewport.offsetTop + viewport.height,
    };
  });
  assert.ok(height <= visibleHeight * 0.75);
  assert.ok(bottom <= visibleBottom, `Panel bottom ${bottom}, visible bottom ${visibleBottom}`);
});

test('Architect sends an explicit catalog activity separately from feedback', async (t) => {
  const { page, application } = await browserPage(t);
  await commandResponses(page);
  await page.goto(new URL('/architect/', application.url).href);
  await selectProject(page);
  const feedback = 'Compare the supplier handoffs.\nPreserve ownership.';
  const instruction = page.getByRole('textbox', { name: /Instruction/ });
  await instruction.fill('--activity survey ' + feedback);
  const submitted = page.waitForRequest('**/commands');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  assert.deepEqual((await submitted).postDataJSON().request, {
    command: 'architecture_update',
    activity: 'survey',
    feedback,
  });
});
