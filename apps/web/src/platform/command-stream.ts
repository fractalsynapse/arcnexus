import { commandStatus, waitingGate } from './command-status.js';
import {
  currentWorkflow,
  type CurrentWorkflow,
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
