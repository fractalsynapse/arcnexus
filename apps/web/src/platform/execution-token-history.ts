import { createElement as h, useEffect, useState } from 'react';
import {
  TokenHistory,
  type RunTokenReport,
  type TokenUsage,
} from '../../../../packages/ui/src/index.js';
import type { ExecutionReference } from '../../../../packages/coordination/src/execution-resources.js';
import { useBrowserPlatform } from './browser-platform.js';
import type { GatewayClient } from './gateway-client.js';
import { useExecution } from './execution-scope.js';
import { runLabel } from './recorded-time.js';

/** Read the active project's retained runs only while the details are open. */
export function ExecutionTokenHistory() {
  const { entries, collection, label } = useExecution();
  if (!collection || !entries?.length) return h('p', null, 'No recorded ' + label.title + ' runs.');
  const key = JSON.stringify(
    entries.map(({ execution, attempt, active }) => [execution, attempt, active]),
  );
  return h(ExecutionTokenReports, { key, path: collection, entries, label: label.title });
}

function ExecutionTokenReports({
  path,
  entries,
  label,
}: {
  path: string;
  entries: readonly ExecutionReference[];
  label: string;
}) {
  const { gateway } = useBrowserPlatform();
  const [runs] = useState(entries);
  const [reports, setReports] = useState<RunTokenReport[]>();
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all(
      runs.map(({ execution, startedAt }, index) => {
        const label = runLabel(startedAt, runs.length - index);
        return runReport(gateway, path, { id: execution, label }, controller.signal);
      }),
    ).then((result) => {
      if (!controller.signal.aborted) setReports(result);
    });
    return () => controller.abort();
  }, [gateway, path, runs]);
  if (!reports) return h('p', { role: 'status' }, 'Loading ' + label + ' run usage…');
  return h(TokenHistory, { label: label + ' run token usage', runs: reports });
}

async function runReport(
  gateway: GatewayClient,
  path: string,
  run: RunTokenReport,
  signal: AbortSignal,
) {
  try {
    const resource = path + '/' + encodeURIComponent(run.id) + '/token-history';
    const { samples } = await gateway.read<{ samples: TokenUsage[] }>(resource, { signal });
    const report = samples.at(-1);
    return { ...run, input: report?.input, output: report?.output };
  } catch {
    return { ...run, unavailable: true };
  }
}
