import { useEffect, useState } from 'react';
import { workflowReceipt, type Receipt } from '../../../../packages/commands/src/browser.js';
import { followGatewayEvents } from './gateway-events.js';
import { useBrowserPlatform } from './browser-platform.js';
import { useResource } from './resource.js';

/** Follow only the receipt behind the selected execution and keep ordered retained observations. */
export function useExecutionReceipt(root?: string, execution?: string) {
  const { gateway } = useBrowserPlatform();
  const path = root && execution && root + '/commands/executions/' + encodeURIComponent(execution);
  const lookup = useResource<Receipt>(path || undefined);
  const receipt = lookup.value?.execution === execution ? lookup.value : undefined;
  const id = receipt?.id;
  const [live, update] = useState<{ path: string; receipt: Receipt }>();
  useEffect(() => {
    if (!id || !root) return;
    const controller = new AbortController();
    const address = root + '/commands/' + id;
    followGatewayEvents(gateway, address, {
      kind: 'receipt',
      signal: controller.signal,
      connection() {},
      receive: (value) => {
        const observed = workflowReceipt.parse(value);
        if (observed.id !== id || observed.execution !== execution) return;
        update((prior) =>
          prior?.path === address && earlier(observed, prior.receipt)
            ? prior
            : { path: address, receipt: observed },
        );
      },
    });
    return () => controller.abort();
  }, [gateway, root, id, execution]);
  return id && live?.path === root + '/commands/' + id ? live.receipt : receipt;
}

function earlier(observed: Receipt, prior: Receipt) {
  return observed.version && prior.version && BigInt(observed.version) < BigInt(prior.version);
}
