import {
  currentWorkflow,
  type CurrentWorkflow,
  type Receipt,
} from '../../../../packages/commands/src/browser.js';
import { operations, type CommandState } from '../../../../packages/ui/src/index.js';
import { followGatewayEvents } from './gateway-events.js';
import type { GatewayClient } from './gateway-client.js';
import type { CommandCatalog } from './command-catalog.js';

export const unavailable: CommandState = { status: 'Unavailable', supported: [] };

/** Follow the latest scoped receipt through the same browser API transport as other displays. */
export function followCommands(
  gateway: GatewayClient,
  path: string,
  signal: AbortSignal,
  connection: (connected: boolean) => void,
  receive: (data: CurrentWorkflow) => void,
) {
  const publish = (data: unknown) => receive(currentWorkflow.parse(data));
  if (
    gateway.followProject(path, signal, {
      kind: 'command',
      connection,
      receive: publish,
    })
  )
    return;
  followGatewayEvents(gateway, path + '/current', {
    kind: 'command',
    signal,
    connection,
    receive: publish,
  });
}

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
  if (receipt?.state === 'waiting') return 'Waiting';
  if (receipt?.state === 'queued' || receipt?.state === 'running') return 'Active';
  return canSubmit ? 'Idle' : 'Unavailable';
}

export function dockState(
  { receipt, canSubmit, canSubmitTask }: CurrentWorkflow,
  scope: string,
  catalog: CommandCatalog,
): CommandState {
  const busy = receipt && receipt.state !== 'finished';
  const contribution = receipt ? catalog.receipt(receipt.request.command) : undefined;
  const operation = contribution?.operation;
  return {
    scope,
    status: commandStatus(receipt, canSubmit),
    requestId: receipt?.id,
    supported: canSubmit
      ? catalog.supported.filter((option) => !busy || (canSubmitTask && option === 'run'))
      : [],
    canCancel: Boolean(busy),
    operation,
    command: operation
      ? operations[operation]
      : receipt?.request.command === 'refine'
        ? 'Refine'
        : undefined,
    execution: receipt?.execution ?? undefined,
    gate: waitingGate(receipt, contribution?.timeline),
  };
}

export function waitingGate(receipt: Receipt | null, inTimeline?: boolean): CommandState['gate'] {
  if (receipt?.state !== 'waiting' || !receipt.gate) return;
  return { ...receipt.gate, key: receipt.id + '/' + receipt.gate.id, inTimeline };
}
