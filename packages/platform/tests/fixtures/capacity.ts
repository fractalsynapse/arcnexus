import assert from 'node:assert/strict';
import type { openPlatform } from '../../src/index.js';

export interface CapacitySelection {
  operator: string;
  project: string;
  remote: string;
  provider: string;
}

export interface CapacityFacts extends CapacitySelection {
  revision: string;
  hosted: true;
  admitted: true;
}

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
