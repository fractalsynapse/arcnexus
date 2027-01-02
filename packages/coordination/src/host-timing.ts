import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { JournalEvent } from './journal-types.js';

interface QueryCost {
  calls: number;
  errors: number;
  rows: number;
  elapsedMs: number;
  databaseMs: number;
  measured: number;
}
interface Scope {
  id: string;
  queries: Map<string, QueryCost>;
}
const active = new AsyncLocalStorage<Scope>();

/** Charge each database round trip only to its innermost Host span. */
export function chargeQuery(
  fingerprint: string,
  elapsedMs: number,
  databaseMs?: number,
  rows?: number,
) {
  const scope = active.getStore();
  if (!scope) return;
  const cost = scope.queries.get(fingerprint) ?? {
    calls: 0,
    errors: 0,
    rows: 0,
    elapsedMs: 0,
    databaseMs: 0,
    measured: 0,
  };
  cost.calls++;
  cost.elapsedMs += elapsedMs;
  if (rows === undefined) cost.errors++;
  else cost.rows += rows;
  if (databaseMs !== undefined) {
    cost.databaseMs += databaseMs;
    cost.measured++;
  }
  scope.queries.set(fingerprint, cost);
}

export type HostPhase =
  | 'activation'
  | 'verification'
  | 'reflection-context'
  | 'milestone'
  | 'checkpoint'
  | 'preparation'
  | 'assembly'
  | 'integration'
  | 'reflection'
  | 'services'
  | 'review';

/** Capture elapsed wall time without persisting arguments, errors, SQL or returned data. */
export async function measureHost<T>(
  phase: HostPhase,
  work: () => Promise<T>,
  record: (entry: object) => JournalEvent,
) {
  const parent = active.getStore()?.id;
  const scope: Scope = { id: randomUUID(), queries: new Map() };
  const start = new Date().toISOString();
  const began = performance.now();
  let failed = true;
  try {
    const result = await active.run(scope, work);
    failed = false;
    return result;
  } finally {
    const elapsedMs = performance.now() - began;
    const queries = Array.from(scope.queries, ([fingerprint, cost]) => ({
      fingerprint,
      ...cost,
      databaseMs: cost.measured ? cost.databaseMs : null,
    }));
    record({ hostTiming: { phase, id: scope.id, parent, start, elapsedMs, failed, queries } });
  }
}
