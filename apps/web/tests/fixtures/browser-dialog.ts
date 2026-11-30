import assert from 'node:assert/strict';
import type { Locator } from 'playwright';

/** Verify that either proposal fills the viewport and restores its original size. */
export async function verifyDialogExpansion(dialog: Locator) {
  const original = await dialog.boundingBox();
  const expand = dialog.getByRole('button', { name: 'Expand dialog', exact: true });
  assert.equal(await expand.count(), 1);
  await expand.click();
  const { width, height } = dialog.page().viewportSize()!;
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width, height });
  await dialog.getByRole('button', { name: 'Collapse dialog', exact: true }).click();
  assert.equal((await dialog.boundingBox())?.width, original?.width);
}

/** Reopening a question while its answer is in flight preserves its draft and submission. */
export async function verifyPendingAnswer(dialog: Locator, trigger: Locator, answer: string) {
  const page = dialog.page();
  let release = () => {};
  let received = () => {};
  const request = new Promise<void>((resolve) => {
    received = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/commands/*/answer', async (route) => {
    received();
    await pending;
    await route.fallback();
  });
  const send = dialog.getByRole('button', { name: 'Send answer' });
  try {
    await send.press('Enter');
    await request;
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await trigger.click();
    assert.equal(await dialog.getByLabel('Answer').inputValue(), answer);
    assert.equal(await send.isDisabled(), true, 'The same gate already has a pending answer');
  } finally {
    release();
  }
}
