import { ExecutionGraph, type TaskGraph } from './execution-graph.js';
import type { ArchitectScorecard } from '../../../../packages/coordination/src/architect-scorecard.js';
import { createElement as h } from 'react';
import {
  Disclosure,
  elapsedTime,
  MetricBar,
  Readouts,
  TokenPair,
  Tooltip,
  useElapsedClock,
  type TokenDetails,
} from '../../../../packages/ui/src/index.js';
import { useResource } from './resource.js';
import { ExecutionTokenHistory } from './execution-token-history.js';
import type { OptimizationMetrics } from '../../../../packages/coordination/src/optimization-metrics.js';

type Reported = { reported?: number | null };
export interface ExecutionMeasurements {
  taskGraph?: TaskGraph;
  wallElapsedMs?: number | null;
  processingElapsedMs?: number | null;
  nativeElapsedMs?: number | null;
  profiles?: Array<{ activeActivations?: number }>;
  usage?: { input_tokens?: Reported; output_tokens?: Reported; cached_input_tokens?: Reported };
  optimization?: OptimizationMetrics;
  scorecard?: ArchitectScorecard;
}

export interface ExecutionMetricsProps {
  value: ExecutionMeasurements;
  path: string;
  refresh?: string;
  running?: boolean;
  label: string;
}

/** Render the current measurements with on-demand details. */
export function ExecutionMetrics({
  value,
  path,
  refresh,
  running = false,
  label,
}: ExecutionMetricsProps) {
  const snapshot = useTickingTimes(value, running);
  const tokens = {
    title: 'Reported tokens across ' + label + ' runs',
    content: h(ExecutionTokenHistory),
  };
  return h(
    'div',
    { className: 'arc-metric-overview' },
    h(Readouts, { className: 'arc-metric-times', values: timeRows(snapshot) }),
    h(TokenMetrics, { usage: value.usage, tokens }),
    value.taskGraph && h(ExecutionGraph, { graph: value.taskGraph }),
    value.scorecard && h(Scorecard, { card: value.scorecard }),
    value.optimization && h(OptimizationReadouts, { value: value.optimization }),
    h(
      Disclosure,
      { label: 'Tools by frequency', variant: 'section' },
      h(ToolFrequency, { path: path + '/tool-counts', refresh }),
    ),
  );
}

function OptimizationReadouts({ value }: { value: OptimizationMetrics }) {
  return h(
    Disclosure,
    { label: 'Optimization assessment', variant: 'section' },
    h(Readouts, {
      values: [
        ['Components assessed', `${value.componentsAssessed} of ${value.projectComponents}`],
        ['Components with citations', value.componentsCited],
        ['Findings assessed', value.independentFindings],
        ['Findings addressed', value.addressedFindings],
        ['Findings with landed changes', value.landedFindings ?? 'No verified landing'],
        ['Guide files proposed', value.proposedGuideFiles],
        ['Guide files landed', value.landedGuideFiles ?? 'No verified landing'],
        ['Effects compared', value.comparisons.length],
      ],
    }),
    h(OptimizationObservations, { value }),
  );
}

function OptimizationObservations({ value }: { value: OptimizationMetrics }) {
  return h(
    'div',
    null,
    value.coverage.length > 0 &&
      h(
        'ul',
        null,
        value.coverage.map(({ component, assessment }) =>
          h('li', { key: component }, `${component} · ${assessment}`),
        ),
      ),
    value.comparisons.length > 0 &&
      h(
        'ul',
        null,
        value.comparisons.map(({ key, comparison }) =>
          h(
            'li',
            { key },
            `${key} · ${comparison.measure} · ${comparison.baseline.value} → ${comparison.followUp.value} · ${comparison.result}`,
          ),
        ),
      ),
  );
}

function useTickingTimes(value: ExecutionMeasurements, running: boolean) {
  const offset = useElapsedClock(running, value);
  const native = (value.profiles ?? []).reduce(
    (count, profile) => count + (profile.activeActivations ?? 0),
    0,
  );
  return {
    wall: liveElapsed(value.wallElapsedMs, offset),
    processing: liveElapsed(value.processingElapsedMs, offset),
    agent: liveElapsed(value.nativeElapsedMs, offset * native),
  };
}

function liveElapsed(milliseconds: number | null | undefined, offset: number) {
  return milliseconds == null ? milliseconds : milliseconds + offset;
}

function timeRows({ wall, processing, agent }: ReturnType<typeof useTickingTimes>) {
  return [
    [
      'Wall time',
      h(MeasuredTime, {
        milliseconds: wall,
        label:
          'Time since the first attempt, including waits between attempts' +
          (processing == null ? '' : ' · Processing time ' + elapsedTime(processing)),
      }),
    ],
    [
      'Agent elapsed',
      h(MeasuredTime, { milliseconds: agent, label: 'Time spent in recorded agent activations' }),
    ],
  ] as const;
}

function TokenMetrics({
  usage,
  tokens,
}: {
  usage: ExecutionMeasurements['usage'];
  tokens: TokenDetails;
}) {
  const input = usage?.input_tokens?.reported;
  const output = usage?.output_tokens?.reported;
  const cached = usage?.cached_input_tokens?.reported;
  const ratio = input != null && input > 0 && cached != null ? cached / input : undefined;
  return h(
    'div',
    { className: 'arc-token-metrics' },
    h(Readouts, {
      values: [
        ['Reported tokens', h(TokenPair, { input, output, details: tokens })],
        ['Token cache rate', ratio == null ? 'Unavailable' : (ratio * 100).toFixed(1) + '%'],
      ],
    }),
    ratio != null && h(MetricBar, { ratio }),
  );
}

function ToolFrequency({ path, refresh }: { path: string; refresh?: string }) {
  const result = useResource<{ entries: Array<{ name: string; calls: number }> }>(path, refresh);
  if (result.error) return h('p', { role: 'alert' }, result.error);
  if (!result.value) return h('p', { role: 'status' }, 'Loading tool counts…');
  const { entries } = result.value;
  if (!entries.length) return h('p', null, 'No tool calls recorded.');
  const maximum = entries.reduce((peak, entry) => Math.max(peak, entry.calls), 0);
  return h(
    'ul',
    { className: 'arc-tool-frequency', 'aria-label': 'Recorded tool calls' },
    entries.map(({ name, calls }) =>
      h(
        'li',
        { key: name },
        h(Readouts, { values: [[name, calls]] }),
        h(MetricBar, { ratio: maximum ? calls / maximum : 0 }),
      ),
    ),
  );
}

function MeasuredTime({ milliseconds, label }: { milliseconds?: number | null; label: string }) {
  return h(Tooltip, { label }, h('span', { tabIndex: 0 }, elapsedTime(milliseconds)));
}

function Scorecard({ card }: { card: ArchitectScorecard }) {
  const { updating, receipt, reflection, delivery, timing } = card;
  return h(
    Disclosure,
    { label: 'Architecture scorecard', variant: 'section' },
    h(Readouts, {
      values: [
        ['Outcome', card.reviewPending ? 'Awaiting approval' : (card.outcome ?? 'In progress')],
        ['Attempts', card.attempts],
        ['First journal entry to review', elapsedTime(timing.toFirstGateMs)],
        ['Updating model time', elapsedTime(updating.nativeMs)],
        ['Direct files read', updating.filesRead],
        ['Component definitions read', updating.componentFilesRead],
        ['Components citing guides', card.assessment?.citingGuides ?? 'Unknown'],
        ['Updating uncached input', updating.uncachedInput ?? 'Unknown'],
        ['All attempts · reported input', receipt.input ?? 'Unknown'],
        ['All attempts · reported output', receipt.output ?? 'Unknown'],
        ['Activations missing usage', receipt.missingUsage],
        ['Completed Reflections', completedReflections(reflection)],
        ['Reflection repairs', reflection.repairs],
        ['Steward proposals', reflection.proposals],
        ['Verified guide files', delivery.verifiedFiles ?? 'Unverified'],
        ['Active time to verification', elapsedTime(timing.activeToVerifiedMs)],
      ],
    }),
  );
}

function completedReflections({ eligible, completed }: ArchitectScorecard['reflection']) {
  return eligible ? completed + ' of ' + eligible : 'None recorded';
}
