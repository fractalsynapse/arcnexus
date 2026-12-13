import { z } from 'zod';
import {
  effectComparison,
  findingKey,
  improvementRecord,
  type ImprovementRecord,
} from '../../architecture/src/improvement.js';
import type { JournalEvent } from './journal-types.js';

const count = z.number().int().nonnegative();
export const optimizationMetrics = z.strictObject({
  mode: improvementRecord.shape.mode,
  componentsAssessed: count,
  projectComponents: count,
  independentFindings: count,
  addressedFindings: count,
  proposedGuideFiles: count,
  landedGuideFiles: count.nullable(),
  coverage: improvementRecord.shape.coverage,
  comparisons: z.array(z.strictObject({ key: findingKey, comparison: effectComparison })),
});

export type OptimizationMetrics = z.output<typeof optimizationMetrics>;

type Observation = {
  architectureOptimization?: unknown;
  architectureDelivery?: string;
  outcome?: { kind: string; commit?: string };
};

/** Measure assessment breadth independently of exact approval and publication. */
export function measureOptimization(
  events: readonly JournalEvent[],
  execution: string,
): OptimizationMetrics | undefined {
  const records = events
    .filter(({ taskID }) => taskID === execution)
    .map(({ observation }) => observation as Observation | null);
  const raw = records.findLast(
    (record) => record?.architectureOptimization,
  )?.architectureOptimization;
  const record = improvementRecord.safeParse(raw).data;
  if (!record) return;
  const { coverage, findings, componentCount, proposal, mode } = record;
  return {
    mode,
    componentsAssessed: coverage.length,
    projectComponents: componentCount,
    independentFindings: findings.length,
    addressedFindings: findings.filter(({ decision }) => decision === 'address').length,
    proposedGuideFiles: proposal?.paths.length ?? 0,
    landedGuideFiles: verifiedGuideFiles(records, proposal),
    coverage,
    comparisons: findings.flatMap((finding) =>
      finding.decision === 'observe' ? [{ key: finding.key, comparison: finding.comparison }] : [],
    ),
  };
}

function verifiedGuideFiles(
  records: readonly (Observation | null)[],
  proposal: ImprovementRecord['proposal'],
) {
  const delivery = records.findLastIndex((event) => !!event?.architectureDelivery);
  if (!proposal || records[delivery]?.architectureDelivery !== proposal.id) return null;
  const landed = records
    .slice(delivery + 1)
    .some((event) => event?.outcome?.kind === 'merged' && event.outcome.commit);
  return landed ? proposal.paths.length : null;
}
