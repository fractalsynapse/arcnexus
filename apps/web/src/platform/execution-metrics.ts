import { createElement as h } from 'react';
import {
  Disclosure,
  elapsedTime,
  Readouts,
  TokenPair,
  Tooltip,
  useElapsedClock,
  type TokenDetails,
} from '../../../../packages/ui/src/index.js';
import { useResource } from './resource.js';
import { ExecutionTokenHistory } from './execution-token-history.js';

type Reported = { reported?: number | null };
export interface ExecutionMeasurements {
  processingElapsedMs?: number | null;
  nativeElapsedMs?: number | null;
  profiles?: Array<{ activeActivations?: number }>;
  usage?: { input_tokens?: Reported; output_tokens?: Reported; cached_input_tokens?: Reported };
}

/** Render the current measurements with on-demand details. */
export function ExecutionMetrics({
  value,
  path,
  refresh,
  running = false,
  label,
}: {
  value: ExecutionMeasurements;
  path: string;
  refresh?: string;
  running?: boolean;
  label: string;
}) {
  const snapshot = useTickingTimes(value, running);
  const tokens = {
    title: 'Reported tokens across ' + label + ' runs',
    content: h(ExecutionTokenHistory),
  };
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(Readouts, { values: metricRows(value, snapshot, tokens, label) }),
    h(
      Disclosure,
      { label: 'Tools by frequency' },
      h(ToolFrequency, { path: path + '/tool-counts', refresh }),
    ),
  );
}

function useTickingTimes(value: ExecutionMeasurements, running: boolean) {
  const offset = useElapsedClock(running && value.processingElapsedMs != null, value);
  const native = (value.profiles ?? []).reduce(
    (count, profile) => count + (profile.activeActivations ?? 0),
    0,
  );
  return {
    processing:
      value.processingElapsedMs == null
        ? value.processingElapsedMs
        : value.processingElapsedMs + offset,
    agent:
      value.nativeElapsedMs == null
        ? value.nativeElapsedMs
        : value.nativeElapsedMs + offset * native,
  };
}

function metricRows(
  value: ExecutionMeasurements,
  { processing, agent }: ReturnType<typeof useTickingTimes>,
  details: TokenDetails,
  label: string,
) {
  const input = value.usage?.input_tokens?.reported;
  const output = value.usage?.output_tokens?.reported;
  const cached = value.usage?.cached_input_tokens?.reported;
  const rate =
    input != null && input > 0 && cached != null
      ? ((cached / input) * 100).toFixed(1) + '%'
      : 'Unavailable';
  return [
    [
      'Processing time',
      h(MeasuredTime, {
        milliseconds: processing,
        label: 'Time spent processing ' + label + ', excluding time waiting between attempts',
      }),
    ],
    [
      'Agent elapsed',
      h(MeasuredTime, { milliseconds: agent, label: 'Time spent in recorded agent activations' }),
    ],
    ['Reported tokens', h(TokenPair, { input, output, details })],
    ['Token cache rate', rate],
  ] as const;
}

function ToolFrequency({ path, refresh }: { path: string; refresh?: string }) {
  const result = useResource<{ entries: Array<{ name: string; calls: number }> }>(path, refresh);
  if (result.error) return h('p', { role: 'alert' }, result.error);
  if (!result.value) return null;
  return result.value.entries.length
    ? h(Readouts, { values: result.value.entries.map(({ name, calls }) => [name, calls] as const) })
    : h('p', null, 'No tool calls recorded.');
}

function MeasuredTime({ milliseconds, label }: { milliseconds?: number | null; label: string }) {
  return h(Tooltip, { label }, h('span', { tabIndex: 0 }, elapsedTime(milliseconds)));
}
