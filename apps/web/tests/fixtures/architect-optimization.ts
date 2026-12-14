import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import type { OptimizationMetrics } from '../../../../packages/coordination/src/optimization-metrics.js';

const optimization: OptimizationMetrics = {
  mode: 'general',
  componentsAssessed: 3,
  componentsCited: 0,
  landedFindings: null,
  projectComponents: 5,
  independentFindings: 2,
  addressedFindings: 0,
  proposedGuideFiles: 0,
  landedGuideFiles: null,
  coverage: [{ component: 'verification', assessment: 'Compared equivalent checks' }],
  comparisons: [
    {
      key: 'fixture-check',
      comparison: {
        scenario: 'Equivalent fixture check',
        measure: 'Exit status',
        result: 'improved',
        baseline: { execution: 'before', sequence: '2', value: '1' },
        followUp: { execution: 'after', sequence: '7', value: '0' },
      },
    },
  ],
};

export const architectMetrics = {
  usage: { input_tokens: { reported: 2400 }, output_tokens: { reported: 300 } },
  optimization,
  scorecard: {
    reviewPending: true,
    attempts: 1,
    updating: { filesRead: 3, componentFilesRead: 2, uncachedInput: 1200 },
    receipt: { input: 2400, output: 300, missingUsage: 0 },
    reflection: { eligible: 0, repairs: 0, proposals: 0 },
    delivery: { verifiedFiles: null },
    timing: { toFirstGateMs: 23000 },
  },
};

export async function verifyOptimizationMetrics(page: Page) {
  await page.getByText('2.4K / 0.3K', { exact: true }).waitFor();
  await page.getByText('Architecture scorecard', { exact: true }).click();
  await page.getByText('Updating uncached input', { exact: true }).waitFor();
  await page.getByText('Unverified', { exact: true }).waitFor();
  await page.getByText('Optimization assessment', { exact: true }).click();
  await page.getByText('Components assessed', { exact: true }).waitFor();
  await page.getByText('3 of 5', { exact: true }).waitFor();
  assert.equal(await page.getByText('Findings assessed', { exact: true }).count(), 1);
  assert.equal(await page.getByText('No verified landing', { exact: true }).count(), 2);
  await page.getByText('fixture-check · Exit status · 1 → 0 · improved', { exact: true }).waitFor();
}
