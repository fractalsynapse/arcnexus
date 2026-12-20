import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright';

export async function openSelect(page: Page, label: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  const menu = page.getByRole('listbox');
  await menu.waitFor();
  return menu;
}

export async function chooseOption(page: Page, label: string, option: string | RegExp) {
  const menu = await openSelect(page, label);
  await menu.getByRole('option', { name: option, exact: true }).click();
}

export async function assertStyledMenu(page: Page, label: string) {
  const select = page.getByRole('combobox', { name: label, exact: true });
  const trigger = await select.evaluate(fieldPalette);
  const menu = await openSelect(page, label);
  assert.deepEqual(await menu.evaluate(fieldPalette), trigger);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await waitForFocus(page, select);
  return select;
}

/** Finish dismissal before a subsequent keypress can reopen the selector. */
export async function waitForFocus(page: Page, control: Locator) {
  await control.and(page.locator(':focus')).waitFor();
}

function fieldPalette(element: Element) {
  const style = getComputedStyle(element);
  return [style.backgroundColor, style.borderColor, style.color];
}
