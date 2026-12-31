import { AsyncLocalStorage } from 'node:async_hooks';
import type { LocalMcp } from './mcp.js';

export const active = new AsyncLocalStorage<{
  host: LocalMcp;
  call: string;
  signal: AbortSignal;
}>();

/** Combine the caller's lifetime with the activation only for disposable shell work. */
export function shellSignal(activation: AbortSignal) {
  const request = active.getStore();
  return request ? AbortSignal.any([activation, request.signal]) : activation;
}
