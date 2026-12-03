import assert from 'node:assert/strict';
import type { openPlatform, CapacitySelection, CapacityFacts } from '../../src/index.js';

export type { CapacitySelection } from '../../src/index.js';

interface CapacityBoundary {
  resolveCapacity(
    request: Request,
    selection: CapacitySelection,
  ): Promise<CapacityFacts | undefined>;
}

/** Assert public installation before exercising the future discovery operation. */
export function capacityBoundary(platform: Awaited<ReturnType<typeof openPlatform>>) {
  assert.equal(
    typeof Reflect.get(platform, 'resolveCapacity'),
    'function',
    'Platform must expose capacity facts before a worker assignment exists',
  );
  return platform as typeof platform & CapacityBoundary;
}
