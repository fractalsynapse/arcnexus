import type { Receipt } from '../../../../packages/commands/src/browser.js';
import type { CommandState } from '../../../../packages/ui/src/index.js';

/** Keep a terminal hold distinct from a live receipt with an open question. */
export function terminalOutcomeStatus(kind: unknown) {
  if (kind === 'cancelled') return 'Cancelled';
  if (kind === 'blocked') return 'Blocked';
  if (kind === 'failed' || kind === 'invalid') return 'Failed';
}

function stopped(receipt: Receipt) {
  const { outcome } = receipt;
  if (!outcome || typeof outcome !== 'object' || !('kind' in outcome)) return;
  if (outcome.kind === 'round' && 'completed' in outcome && !outcome.completed) return 'Failed';
  return terminalOutcomeStatus(outcome.kind);
}

export function commandStatus(receipt: Receipt | null, canSubmit: boolean): CommandState['status'] {
  if (receipt?.state === 'finished') return stopped(receipt) ?? 'Completed';
  if (receipt?.state === 'waiting' || receipt?.pendingCheck) return 'Waiting';
  if (receipt?.state === 'queued' || receipt?.state === 'running') return 'Active';
  return canSubmit ? 'Idle' : 'Unavailable';
}

export function waitingGate(receipt: Receipt | null, inTimeline?: boolean): CommandState['gate'] {
  if (receipt?.state !== 'waiting' || !receipt.gate) return;
  return { ...receipt.gate, key: receipt.id + '/' + receipt.gate.id, inTimeline };
}
