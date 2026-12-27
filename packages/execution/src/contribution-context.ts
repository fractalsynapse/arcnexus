import { AsyncLocalStorage } from 'node:async_hooks';
import { textDigest } from '../../foundation/src/index.js';
import type { ContributionWorkspace } from './milestone-workspace.js';

export const active = new AsyncLocalStorage<ContributionWorkspace>();

/** The same trusted binding selects both the service and verification project. */
export function serviceScope() {
  const space = active.getStore();
  if (space) return textDigest(space.branch);
}
