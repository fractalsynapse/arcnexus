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
  componentsCited: count,
  landedFindings: count.nullable(),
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
  const record = latestAssessment(records);
  if (!record) return;
  const { coverage, findings, componentCount, proposal, mode } = record;
  const landedGuideFiles = verifiedGuideFiles(records, proposal);
  const addressedFindings = findings.filter(({ decision }) => decision === 'address').length;
  return {
    mode,
    componentsAssessed: coverage.length,
    componentsCited: coverage.filter(
      ({ source, observations }) => source?.length || observations?.length,
    ).length,
    landedFindings: landedGuideFiles === null ? null : addressedFindings,
    projectComponents: componentCount,
    independentFindings: findings.length,
    addressedFindings,
    proposedGuideFiles: proposal?.paths.length ?? 0,
    landedGuideFiles,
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

function latestAssessment(records: readonly (Observation | null)[]) {
  const raw = records.findLast(
    (record) => record?.architectureOptimization,
  )?.architectureOptimization;
  return improvementRecord.safeParse(raw).data;
}
