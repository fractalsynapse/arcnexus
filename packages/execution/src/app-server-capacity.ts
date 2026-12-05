import { setTimeout } from 'node:timers/promises';

export const appServerCapacityBackoff = 'ARC_CODEX_CAPACITY_BACKOFF_MS';

/** Read the initial delay from trusted runtime configuration without imposing a default. */
export function capacityBackoffDelay(value: string | undefined) {
  if (value === undefined) return;
  if (!/^[1-9][0-9]*$/.test(value))
    throw new Error(appServerCapacityBackoff + ' must be a positive integer in milliseconds');
  return BigInt(value);
}

/** Split waits only at Node's timer range so a large delay never wraps into an immediate retry. */
export async function waitForCapacity(delay: bigint, signal: AbortSignal) {
  signal.throwIfAborted();
  const maxTimerDelay = 0x7fffffffn;
  try {
    while (delay > maxTimerDelay) {
      await setTimeout(Number(maxTimerDelay), undefined, { signal });
      delay -= maxTimerDelay;
    }
    await setTimeout(Number(delay), undefined, { signal });
  } finally {
    signal.throwIfAborted();
  }
}
