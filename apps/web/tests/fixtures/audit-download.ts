import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright';
import type { TimelineFrame } from '../../src/platform/timeline-stream.js';

/** Read the machine journal from the browser's actual export action. */
export async function downloadAudit<Observation>(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Audit' }).click();
  const download = await pending;
  assert.match(download.suggestedFilename(), /\.jsonl$/);
  return (await readFile(await download.path(), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as TimelineFrame & { observation: Observation });
}
