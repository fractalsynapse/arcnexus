import {
  currentWorkflow,
  type CurrentWorkflow,
  type Receipt,
} from '../../../../packages/commands/src/browser.js';
import {
  operations,
  type CommandState,
  type Operation,
} from '../../../../packages/ui/src/index.js';
import { followGatewayEvents } from './gateway-events.js';
import type { GatewayClient } from './gateway-client.js';

export const unavailable: CommandState = { status: 'Unavailable', supported: [] };
const supported: readonly Operation[] = ['plan', 'architect', 'run'];

const commandOperations: Partial<Record<Receipt['request']['command'], Operation>> = {
  task_plan: 'plan',
  task_run: 'run',
  architecture_update: 'architect',
};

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

function stopped(receipt: Receipt) {
  const { outcome } = receipt;
  if (!outcome || typeof outcome !== 'object' || !('kind' in outcome)) return;
  if (outcome.kind === 'cancelled') return 'Cancelled';
  if (outcome.kind === 'blocked') return 'Waiting';
  if (outcome.kind === 'failed' || outcome.kind === 'invalid') return 'Failed';
  if (outcome.kind === 'round' && 'completed' in outcome && !outcome.completed) return 'Failed';
}

function status(receipt: Receipt | null, canSubmit: boolean): CommandState['status'] {
  if (receipt?.state === 'finished') return stopped(receipt) ?? 'Completed';
  if (receipt?.state === 'waiting') return 'Waiting';
  if (receipt?.state === 'queued' || receipt?.state === 'running') return 'Active';
  return canSubmit ? 'Idle' : 'Unavailable';
}

export function dockState({ receipt, canSubmit }: CurrentWorkflow, scope: string): CommandState {
  const busy = receipt && receipt.state !== 'finished';
  const operation = receipt && commandOperations[receipt.request.command];
  return {
    scope,
    status: status(receipt, canSubmit),
    requestId: receipt?.id,
    supported: canSubmit && !busy ? supported : [],
    canCancel: Boolean(busy),
    operation: operation ?? undefined,
    command: operation ? operations[operation] : receipt ? 'Refine' : undefined,
    execution: receipt?.execution ?? undefined,
    gate:
      receipt?.state === 'waiting' && receipt.gate
        ? {
            ...receipt.gate,
            key: receipt.id + '/' + receipt.gate.id,
            inTimeline:
              receipt.request.command === 'task_plan' ||
              receipt.request.command === 'architecture_update',
          }
        : undefined,
  };
}
