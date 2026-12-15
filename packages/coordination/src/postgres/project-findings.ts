import { historySelections } from '../../../architecture/src/index.js';
import { z } from 'zod';
import {
  effectComparison,
  findingDecision,
  proposalCitation,
  findingKey,
  findingReference,
  followUp,
  implementationDecision,
  improvementRecord,
  type ImprovementRecord,
} from '../../../architecture/src/improvement.js';
import { textDigest } from '../../../foundation/src/index.js';
import type { HistoryDatabase } from './artifacts.js';
import { projectJournals } from './retired-discovery.js';

export const findingsSelection = historySelections.findings;
const status = findingsSelection.shape.status.unwrap().exclude(['unresolved']);
const attention = findingsSelection.shape.attention.unwrap();
const implementation = findingReference.extend({
  finding: implementationDecision,
  revision: z.string(),
  inputs: z.record(z.string(), z.string()),
  reopenedBy: findingReference.optional(),
  changedPaths: z.array(z.string()).optional(),
});
const guideReview = z.object({
  id: z.string(),
  action: z.enum(['approve', 'decline', 'revise']),
});
const adoption = findingReference.extend({
  commit: z.string(),
  proposal: z.string(),
  decision: z.string(),
  paths: z.array(z.string()),
  effect: effectComparison.optional(),
});
const lifecycle = z.strictObject({
  state: z.enum([
    'proposed',
    'reviewed',
    'awaiting-comparison',
    'demonstrated',
    'contradicted',
    'inconclusive',
    'reopened',
    'classified',
  ]),
  adoptions: z.number().int().nonnegative(),
  superseded: z.number().int().nonnegative(),
  history: z.array(adoption).optional(),
});
const summary = z.strictObject({
  key: findingKey,
  summary: z.string(),
  relatedKeys: z.array(findingKey),
  components: z.array(z.string()),
  status,
  attention: attention.optional(),
  lifecycle: lifecycle.optional(),
  proposalCount: z.number().int().nonnegative(),
  latestProposal: findingReference
    .extend({ id: z.string(), comparison: followUp.optional(), success: z.string().optional() })
    .optional(),
  proposalSources: z.array(findingReference.extend({ id: z.string() })).optional(),
  latestDecision: findingReference.extend({ finding: findingDecision }).optional(),
  implementation: implementation.optional(),
  latestReview: findingReference.extend(guideReview.shape).optional(),
  landing: findingReference.extend({ commit: z.string() }).optional(),
  effect: effectComparison.optional(),
});

export const projectFindingsResult = z.strictObject({ findings: z.array(summary) });

/** Apply changes visible in the steward's captured Git tree to its findings view. */
export function capturedFindings(
  value: unknown,
  source: { revision?: string; paths: readonly string[]; read(path: string): string },
  attention: z.output<typeof findingsSelection>['attention'],
) {
  const { findings } = projectFindingsResult.parse(value);
  const digests = new Map<string, string | null>();
  const paths = new Set(source.paths);
  for (const finding of findings) {
    if (finding.attention !== 'implementation' || !finding.implementation) continue;
    if (source.revision === finding.implementation.revision) continue;
    const changedPaths = Object.entries(finding.implementation.inputs).flatMap(([path, prior]) => {
      if (!digests.has(path))
        digests.set(path, paths.has(path) ? textDigest(source.read(path)) : null);
      return digests.get(path) === prior ? [] : [path];
    });
    if (!changedPaths.length) continue;
    finding.attention = 'guide';
    finding.implementation.changedPaths = changedPaths;
  }
  return {
    findings: attention ? findings.filter((finding) => finding.attention === attention) : findings,
  };
}

const storedProposal = z.object({
  id: z.string(),
  key: findingKey.optional(),
  component: z.string(),
  components: z.array(z.string()).optional(),
  boundary: z.string(),
  observation: z.string().optional(),
  improvement: z.string(),
  success: z.string().optional(),
  comparison: followUp.optional(),
  observations: z.array(proposalCitation).optional(),
});

type Source = z.output<typeof findingReference>;
type Finding = Omit<z.output<typeof summary>, 'components' | 'proposalCount'> & {
  adoptions: z.output<typeof adoption>[];
  components: Set<string>;
  proposals: Map<string, Source & { id: string }>;
};

type Record = Source & {
  proposals: unknown;
  proposal: unknown;
  assessment: unknown;
  review: unknown;
  delivery: string | null;
  commit: string | null;
};

type OptimizationEvent = Record & { optimization?: ImprovementRecord };
type DeliveryHistory = {
  batches: Map<string, ImprovementRecord['findings']>;
  deliveries: Map<string, string>;
};

const improvementEvents = `
  SELECT r.task_id AS execution, e.id::text AS sequence,
    event->'stewardProposals' AS proposals, event->'stewardProposal' AS proposal,
    event->'architectureOptimization' AS assessment, event->>'architectureDelivery' AS delivery,
    event->'architectureDecision' AS review,
    CASE WHEN event#>>'{outcome,kind}'='merged' THEN event#>>'{outcome,commit}' END AS commit
  FROM arcnexus_coordination.events e
  JOIN arcnexus_coordination.runs r ON r.project=e.project AND r.id=e.run
  CROSS JOIN LATERAL (SELECT e.content::jsonb AS event) as parsed
  WHERE r.project IN ${projectJournals} AND r.task_id IS NOT NULL
    AND event ?| ARRAY['stewardProposals','stewardProposal','architectureOptimization',
                       'architectureDecision','architectureDelivery','outcome']
  ORDER BY e.id
`;

/** Derive one project view from retained proposals, assessments, and the Host's exact delivery. */
export async function readProjectFindings(
  database: HistoryDatabase,
  project: string | undefined,
  input: z.output<typeof findingsSelection>,
) {
  if (!project) throw new Error('Project history is unavailable');
  const { rows } = await database.query<Record>(improvementEvents, [project]);
  const records = activeDecisions(rows);
  const related = relatedKeys(records);
  const findings = collectFindings(records, related);
  for (const [alias] of related)
    findings.get(canonicalKey(related, alias))?.relatedKeys.push(alias);
  const selection = { ...input, key: input.key && canonicalKey(related, input.key) };
  return {
    findings: [...findings.values()]
      .filter((finding) => matches(finding, selection))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(({ components, proposals, adoptions, ...finding }) => ({
        lifecycle: progress(finding, adoptions, !!input.key),
        ...finding,
        relatedKeys: finding.relatedKeys.sort(),
        components: [...components].sort(),
        proposalCount: proposals.size,
        attention: findingAttention(finding),
        ...(input.key && { proposalSources: [...proposals.values()] }),
      })),
  };
}

/** A revision withdraws this draft's proposed edits, not independent findings or steward evidence. */
function activeDecisions(rows: Record[]): OptimizationEvent[] {
  const revised = new Set<string>();
  for (const row of rows) {
    const choice = guideReview.safeParse(row.review).data;
    if (!choice) continue;
    const key = batchKey(row.execution, choice.id);
    if (choice.action === 'revise') revised.add(key);
    else revised.delete(key);
  }
  return rows.map((row) => {
    const optimization = improvementRecord.safeParse(row.assessment).data;
    if (optimization?.proposal && revised.has(batchKey(row.execution, optimization.proposal.id)))
      optimization.findings = optimization.findings.filter(
        (finding) => finding.decision !== 'address',
      );
    return { ...row, optimization };
  });
}

/** Distinct decisions in one assessment must stay distinct even through indirect aliases. */
function relatedKeys(records: readonly OptimizationEvent[]) {
  const decisions = new Map<string, Set<ImprovementRecord>>();
  for (const { optimization } of records) {
    if (!optimization) continue;
    for (const { key } of optimization.findings) {
      const assessments = decisions.get(key) ?? new Set<ImprovementRecord>();
      assessments.add(optimization);
      decisions.set(key, assessments);
    }
  }
  const related = new Map<string, string>();
  for (const { optimization } of records)
    for (const { key, relatedKeys } of optimization?.findings ?? [])
      for (const alias of relatedKeys ?? []) {
        const destination = canonicalKey(related, key);
        const source = canonicalKey(related, alias);
        if (source === destination) continue;
        const target = decisions.get(destination)!;
        const incoming = decisions.get(source);
        if (incoming && [...incoming].some((record) => target.has(record))) continue;
        for (const record of incoming ?? []) target.add(record);
        related.set(source, destination);
      }
  return related;
}

function collectFindings(
  records: readonly OptimizationEvent[],
  related: ReadonlyMap<string, string>,
) {
  const findings = new Map<string, Finding>();
  const history: DeliveryHistory = { batches: new Map(), deliveries: new Map() };
  for (const row of records) {
    const { execution, sequence } = row;
    const reference = { execution, sequence };
    for (const item of Array.isArray(row.proposals) ? row.proposals : [row.proposal])
      recordProposal(findings, related, reference, item);
    const assessment = row.optimization;
    if (assessment) {
      if (assessment.proposal)
        history.batches.set(batchKey(execution, assessment.proposal.id), assessment.findings);
      for (const decision of assessment.findings)
        recordDecision(
          findings,
          canonicalKey(related, decision.key),
          reference,
          decision,
          assessment,
        );
    }
    recordDeliveryProgress({ row, reference, related, findings, history });
  }
  return findings;
}

type DeliveryProgress = {
  row: Record;
  reference: Source;
  related: ReadonlyMap<string, string>;
  findings: Map<string, Finding>;
  history: DeliveryHistory;
};

function recordDeliveryProgress({ row, reference, related, findings, history }: DeliveryProgress) {
  const { batches, deliveries } = history;
  const { execution } = reference;
  const review = guideReview.safeParse(row.review).data;
  if (review)
    recordReview(
      findings,
      related,
      { ...reference, ...review },
      batches.get(batchKey(execution, review.id)),
    );
  if (row.delivery) deliveries.set(execution, row.delivery);
  const id = deliveries.get(execution);
  if (!row.commit || !id) return;
  recordLanding(
    findings,
    related,
    { ...reference, commit: row.commit },
    id,
    batches.get(batchKey(execution, id)) ?? [],
  );
  deliveries.delete(execution);
}

function recordReview(
  findings: Map<string, Finding>,
  related: ReadonlyMap<string, string>,
  review: NonNullable<Finding['latestReview']>,
  batch: ImprovementRecord['findings'] | undefined,
) {
  for (const { key, reason, decision } of batch ?? [])
    if (decision === 'address')
      getFinding(findings, canonicalKey(related, key), reason).latestReview = review;
}

function recordLanding(
  findings: Map<string, Finding>,
  related: ReadonlyMap<string, string>,
  landing: NonNullable<Finding['landing']>,
  proposal: string,
  batch: ImprovementRecord['findings'],
) {
  for (const item of batch) {
    if (item.decision !== 'address') continue;
    const { key, reason, paths } = item;
    const finding = getFinding(findings, canonicalKey(related, key), reason);
    finding.adoptions.push({ ...landing, proposal, decision: reason, paths });
    finding.landing = landing;
    finding.status = 'awaiting-effect';
    finding.effect = undefined;
    finding.implementation = undefined;
  }
}

function canonicalKey(related: ReadonlyMap<string, string>, key: string) {
  for (let next = related.get(key); next; next = related.get(key)) key = next;
  return key;
}

function batchKey(execution: string, proposal: string) {
  return JSON.stringify([execution, proposal]);
}

function getFinding(findings: Map<string, Finding>, key: string, summary: string) {
  const existing = findings.get(key);
  if (existing) return existing;
  const finding: Finding = {
    key,
    summary,
    relatedKeys: [],
    status: 'open',
    components: new Set(),
    adoptions: [],
    proposals: new Map(),
  };
  findings.set(key, finding);
  return finding;
}

function recordProposal(
  findings: Map<string, Finding>,
  related: ReadonlyMap<string, string>,
  source: Source,
  value: unknown,
) {
  const proposal = storedProposal.safeParse(value).data;
  if (!proposal) return;
  const { id, component, boundary, improvement, observation, comparison, success } = proposal;
  const key = proposal.key ?? 'legacy-' + textDigest(JSON.stringify([boundary, improvement]));
  const finding = getFinding(findings, canonicalKey(related, key), observation ?? improvement);
  if (finding.proposals.has(id)) return;
  for (const affected of proposal.components ?? [component]) finding.components.add(affected);
  finding.proposals.set(id, { ...source, id });
  finding.latestProposal = { ...source, id, comparison, success };
  if (
    finding.implementation &&
    !finding.implementation.reopenedBy &&
    hasNewEvidence(proposal, finding.implementation.sequence)
  )
    finding.implementation.reopenedBy = source;
  const previouslyObserved = finding.effect?.followUp.sequence;
  if (
    finding.status === 'improved' &&
    previouslyObserved &&
    hasNewEvidence(proposal, previouslyObserved)
  )
    finding.status = 'open';
}

function hasNewEvidence(proposal: z.output<typeof storedProposal>, after: string) {
  return proposal.observations?.some(
    (ref) => BigInt(typeof ref === 'string' ? ref : ref.sequence) > BigInt(after),
  );
}

function recordDecision(
  findings: Map<string, Finding>,
  key: string,
  source: Source,
  decision: z.output<typeof findingDecision>,
  { revision, implementationInputs }: ImprovementRecord,
) {
  const finding = getFinding(findings, key, decision.reason);
  for (const component of decision.components) finding.components.add(component);
  finding.latestDecision = { ...source, finding: decision };
  if (decision.decision === 'implementation')
    recordImplementation(finding, {
      ...source,
      revision,
      finding: decision,
      inputs: implementationInputs?.[decision.key] ?? {},
    });
  if (decision.decision === 'open') {
    finding.implementation = undefined;
    finding.summary = decision.reason;
    finding.status = 'open';
    finding.effect = undefined;
  }
  if (decision.decision === 'observe') recordEffect(finding, decision.comparison);
}

function recordEffect(finding: Finding, comparison: z.output<typeof effectComparison>) {
  if (!finding.landing) return;
  const landed = BigInt(finding.landing.sequence);
  if (
    BigInt(comparison.baseline.sequence) >= landed ||
    BigInt(comparison.followUp.sequence) <= landed
  )
    return;
  finding.effect = comparison;
  const adopted = finding.adoptions.at(-1);
  if (adopted) adopted.effect = comparison;
  finding.status = comparison.result === 'improved' ? 'improved' : 'open';
}

function recordImplementation(
  finding: Finding,
  implementation: NonNullable<Finding['implementation']>,
) {
  finding.components.add(implementation.finding.owner);
  finding.status = 'open';
  finding.effect = undefined;
  finding.implementation = implementation;
}

function findingAttention(
  finding: Pick<Finding, 'status' | 'implementation'>,
): z.output<typeof attention> | undefined {
  if (finding.status === 'improved') return;
  if (finding.status === 'awaiting-effect') return 'effect';
  return finding.implementation && !finding.implementation.reopenedBy ? 'implementation' : 'guide';
}

function matches(
  finding: Finding,
  { key, component, status, attention }: z.output<typeof findingsSelection>,
) {
  return (
    (!key || finding.key === key) &&
    (!component || finding.components.has(component)) &&
    (!attention || attention === findingAttention(finding)) &&
    (!status ||
      (status === 'unresolved' ? finding.status !== 'improved' : finding.status === status))
  );
}

type Stage = Pick<Finding, 'effect' | 'status' | 'latestReview' | 'latestDecision' | 'landing'>;

function effectState(item: Stage): z.output<typeof lifecycle>['state'] {
  if (item.status === 'improved') return 'demonstrated';
  if (item.status === 'awaiting-effect') return 'awaiting-comparison';
  if (item.effect?.result === 'regressed') return 'contradicted';
  if (item.effect?.result === 'unchanged') return 'inconclusive';
  if (item.landing) return 'reopened';
  if (item.latestReview) return 'reviewed';
  return item.latestDecision ? 'classified' : 'proposed';
}

/** Preserve the exact landed decision even when a later observation replaces latestDecision. */
function progress(item: Stage, history: Finding['adoptions'], include: boolean) {
  return {
    state: effectState(item),
    adoptions: history.length,
    superseded: Math.max(0, history.length - 1),
    ...(include && { history }),
  };
}
