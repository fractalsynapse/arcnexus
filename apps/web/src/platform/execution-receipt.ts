import { useEffect, useState } from 'react';
import { workflowReceipt, type Receipt } from '../../../../packages/commands/src/browser.js';
import { followGatewayEvents } from './gateway-events.js';
import { useBrowserPlatform } from './browser-platform.js';
import { useResource } from './resource.js';

/** Follow only the authorized receipt behind the selected execution. */
export function useExecutionReceipt(root?: string, execution?: string, requested?: string) {
  const path =
    root &&
    (requested
      ? receiptPath(root, requested)
      : execution && root + '/commands/executions/' + encodeURIComponent(execution));
  const lookup = useResource<Receipt>(path || undefined);
  const receipt = validReceipt(lookup.value, requested, execution);
  const id = requested ?? receipt?.id;
  const live = useLiveReceipt(
    root && id ? receiptPath(root, id) : undefined,
    id,
    requested ? undefined : execution,
  );
  return live ?? receipt;
}

function receiptPath(root: string, id: string) {
  return root + '/commands/' + encodeURIComponent(id);
}

function validReceipt(value?: Receipt, requested?: string, execution?: string) {
  if (
    !value ||
    (requested && value.id !== requested) ||
    (execution && value.execution !== execution)
  )
    return;
  return workflowReceipt.safeParse(value).data;
}

function useLiveReceipt(address?: string, id?: string, execution?: string) {
  const { gateway } = useBrowserPlatform();
  const [live, update] = useState<{ path: string; receipt: Receipt }>();
  useEffect(() => {
    if (!address || !id) return;
    const controller = new AbortController();
    followGatewayEvents(gateway, address, {
      kind: 'receipt',
      signal: controller.signal,
      connection() {},
      receive: (value) => {
        const observed = workflowReceipt.parse(value);
        if (observed.id !== id || (execution && observed.execution !== execution)) return;
        update((prior) =>
          prior?.path === address && earlier(observed, prior.receipt)
            ? prior
            : { path: address, receipt: observed },
        );
      },
    });
    return () => controller.abort();
  }, [gateway, address, id, execution]);
  return live?.path === address ? live?.receipt : undefined;
}

function earlier(observed: Receipt, prior: Receipt) {
  return observed.version && prior.version && BigInt(observed.version) < BigInt(prior.version);
}
