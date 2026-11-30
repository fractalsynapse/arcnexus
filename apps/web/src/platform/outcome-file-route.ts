import { z } from 'zod';
import {
  executionFileRoute,
  type ExecutionPhase,
} from '../../../../packages/coordination/src/execution-resources.js';

export function outcomeFilePagePath(phase: ExecutionPhase) {
  return '/' + phase + '/recorded-file/';
}

export function outcomeFileAddress(detail: string, file: string, sequence?: string) {
  const query = new URLSearchParams({ file });
  if (sequence) query.set('sequence', sequence);
  return detail + executionFileRoute + '?' + query;
}

export function outcomeFilePage(address: string, path: string) {
  const phase =
    addressPattern.exec(address.split('?')[0] ?? '')?.[1] === 'architect' ? 'architect' : 'plan';
  return outcomeFilePagePath(phase) + '?' + new URLSearchParams({ address, path });
}

const addressPattern =
  /^\/projects\/[a-zA-Z0-9-]+\/(plan|architect)-executions\/[a-zA-Z0-9_-]+\/file$/;
const fileRoute = z.object({ address: z.string(), path: z.string() });

/** Keep full-page reads confined to the same execution file resource used by dialogs. */
export function readOutcomeFilePage(location: string) {
  const url = new URL(location, 'https://arcnexus.invalid');
  const route = fileRoute.safeParse(Object.fromEntries(url.searchParams));
  if (!route.success) return;
  const address = URL.parse(route.data.address, url.origin);
  if (!address || address.origin !== url.origin) return;
  const phase = addressPattern.exec(address.pathname)?.[1] as ExecutionPhase | undefined;
  if (!phase || url.pathname !== outcomeFilePagePath(phase)) return;
  return { address: address.pathname + address.search, path: route.data.path, phase };
}
