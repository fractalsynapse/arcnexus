import { z } from 'zod';

/** One setting shared by authenticated API, browser and terminal clients. */
export const concurrencySettings = z.strictObject({ agentConcurrency: z.int().positive() });
export const concurrencyPath = '/settings/concurrency';

export function parseConcurrency(text: string) {
  if (!/^[1-9][0-9]*$/.test(text)) throw Error('Enter a positive integer for concurrent agents.');
  return concurrencySettings.parse({ agentConcurrency: Number(text) });
}
