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
