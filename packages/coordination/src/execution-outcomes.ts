import type { ArchitectureProposalDetail } from '../../architecture/src/review.js';
import type { Plan } from '../../direction/src/index.js';
import { checkMatches } from '../../foundation/src/index.js';
import type { Verdict } from '../../verification/src/index.js';
import { z } from 'zod';
import {
  collectExecutionResponses,
  modelResponse,
  type ModelResponse,
} from './execution-responses.js';
import type { JournalEvent } from './journal-types.js';
import {
  architectureResult,
  directorResult,
  reviewerResult,
  type ResultFields,
} from './outcome-fields.js';

type Fact = {
  nativeStarted?: { activation: string };
  nativeFinished?: { activation: string };
  nativeEvent?: { activation: string; event?: { item?: { type?: string } } };
  scope?: { owner: string; activity: string; expected?: 'pass' | 'fail' };
  check?: {
    id: string;
    status: number | null | 'not-applicable';
    reason?: string;
    diagnostic?: string;
    prerequisite?: string;
  };
  editReceipt?: { path: string };
  architectureProposal?: { proposal?: ArchitectureProposalDetail };
  architectureAssessment?: { summary: string };
  plannerProposal?: { proposal?: Record<string, unknown> };
  objectiveRecommendation?: { batch?: Record<string, unknown> };
  verdict?: Verdict;
  plan?: Plan;
  assessment?: { summary?: string };
  activation?: { owner: string; step: string; outcome: { kind: string } };
  projectRequest?: { kind: string };
  architectureResponseRepair?: unknown;
  plannerResponseRepair?: unknown;
  stewardResponseRepair?: unknown;
  reviewerResponseRepair?: unknown;
  reviewerCitationRepair?: unknown;
};

type Window = { activation: string; plan?: Plan; facts: Fact[] };

export const executionOutcomeResponse = modelResponse
  .pick({ message: true })
  .extend({
    result: z.record(z.string(), z.unknown()),
  })
  .strict();

/** Project completed, substantive results from the same journal used for the raw timeline. */
export function collectExecutionOutcomes(events: readonly JournalEvent[]) {
  const windows = outcomeWindows(events);
  return collectExecutionResponses(events).flatMap((response) => {
    const result = outcomeResult(response, windows.get(response.sequence));
    return result ? [{ ...response, result }] : [];
  });
}

function outcomeWindows(events: readonly JournalEvent[]) {
  const plans = new Map<string, Plan>();
  const open = new Map<number, Window>();
  const windows = new Map<string, Window>();
  for (const { run, taskID, sequence, observation } of events) {
    if (!observation || typeof observation !== 'object') continue;
    const fact = observation as Fact;
    if (fact.plan) plans.set(taskID, fact.plan);
    if (fact.nativeStarted)
      open.set(run, {
        activation: fact.nativeStarted.activation,
        plan: plans.get(taskID),
        facts: [],
      });
    const current = open.get(run);
    if (!current) continue;
    current.facts.push(fact);
    if (
      fact.nativeEvent?.activation === current.activation &&
      fact.nativeEvent.event?.item?.type === 'agent_message'
    )
      windows.set(sequence, current);
  }
  return windows;
}

function outcomeResult(response: ModelResponse, window?: Window): ResultFields | undefined {
  const raw = responseFields(response.message);
  const facts = window?.facts ?? [];
  if (facts.some(unresolvedResponse) || nonterminal.has(raw.kind)) return;
  const recorded = recordedFields(raw, facts, window?.plan);
  if (recorded) return cleanFields(recorded);
  if (raw.kind === 'completed') return stewardResult(raw, response.actor, facts);
  if (requiresReceipt.has(raw.kind) || (raw.changes && raw.consequences && raw.purpose)) return;
  if (
    response.actor?.component === 'planner' &&
    response.actor.activity === 'planning' &&
    (raw.ratings || raw.drafts)
  )
    return;
  return cleanFields(raw);
}

function recordedFields(raw: ResultFields, facts: readonly Fact[], assessmentPlan?: Plan) {
  const proposal = facts.find(({ architectureProposal }) => architectureProposal?.proposal)
    ?.architectureProposal?.proposal;
  if (proposal) return architectureResult(proposal);
  const assessment = facts.find(
    ({ architectureAssessment }) => architectureAssessment,
  )?.architectureAssessment;
  if (assessment) return { summary: assessment.summary, evidence: raw.evidence };
  const verdict = facts.find(({ verdict }) => verdict)?.verdict;
  if (verdict) return reviewerResult(verdict, assessmentPlan);
  if (raw.kind === 'plan') {
    const plan = facts.find(({ plan }) => plan)?.plan;
    return plan && directorResult(plan);
  }
  const planning = facts.find(
    ({ plannerProposal, objectiveRecommendation }) =>
      plannerProposal?.proposal || objectiveRecommendation?.batch,
  );
  const report = planning?.plannerProposal?.proposal ?? planning?.objectiveRecommendation?.batch;
  if (report) return report;
  if (raw.kind === 'satisfied')
    return { summary: facts.find(({ assessment }) => assessment?.summary)?.assessment?.summary };
}

const nonterminal = new Set<unknown>(['question', 'supplier', 'research', 'repair', 'blocked']);
const requiresReceipt = new Set<unknown>([
  'accepted',
  'rejected',
  'proposal',
  'no-change',
  'confirm-draft',
  'plan',
  'satisfied',
]);

function unresolvedResponse(fact: Fact) {
  return (
    fact.projectRequest ||
    fact.plannerResponseRepair ||
    fact.stewardResponseRepair ||
    fact.architectureResponseRepair ||
    fact.reviewerResponseRepair ||
    fact.reviewerCitationRepair
  );
}

function responseFields(message: string): ResultFields {
  try {
    const value: unknown = JSON.parse(message);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as ResultFields;
    return typeof value === 'string' ? { summary: value } : {};
  } catch {
    return { summary: message };
  }
}

const internalFields = new Set(['id', 'kind', 'candidate', 'verification', 'baseline', 'revision']);

function cleanFields(fields: ResultFields) {
  const entries = Object.entries(fields).filter(
    ([key, value]) =>
      !internalFields.has(key) &&
      value != null &&
      (typeof value === 'string'
        ? value.trim()
        : typeof value === 'object'
          ? Object.keys(value).length
          : true),
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function stewardResult(raw: ResultFields, actor: ModelResponse['actor'], facts: readonly Fact[]) {
  const checkpoint = facts.findIndex(
    ({ activation }) =>
      activation?.owner === actor?.component && activation?.step === actor?.activity,
  );
  if (facts[checkpoint]?.activation?.outcome.kind !== 'completed') return;
  const observed = checkpoint >= 0 ? facts.slice(0, checkpoint + 1) : facts;
  const finish = observed.findIndex(({ nativeFinished }) => nativeFinished);
  const files = new Set(
    observed
      .slice(0, finish < 0 ? undefined : finish)
      .flatMap(({ editReceipt }) => editReceipt?.path ?? []),
  );
  return cleanFields({
    summary: raw.summary ?? raw.answer,
    filesChanged: [...files],
    checks: observedChecks(observed, actor, finish),
  });
}

function observedChecks(facts: readonly Fact[], actor: ModelResponse['actor'], finish: number) {
  const checks = new Map<string, { check: string; result: string; detail?: string }>();
  for (const [index, { check, scope }] of facts.entries()) {
    if (
      !check ||
      (scope
        ? scope.owner !== actor?.component || scope.activity !== actor?.activity
        : index > finish)
    )
      continue;
    const result = checkLabel(check, scope?.expected);
    checks.set(check.id, { check: check.id, result, detail: check.diagnostic ?? check.reason });
  }
  return [...checks.values()];
}

function checkLabel(check: NonNullable<Fact['check']>, expected?: 'pass' | 'fail') {
  if (check.status === 'not-applicable') return 'Not applicable';
  if (check.status === null || check.diagnostic || check.prerequisite) return 'Unavailable';
  if (expected === 'fail')
    return checkMatches(check, expected) ? 'Failed as expected' : 'Passed unexpectedly';
  return checkMatches(check) ? 'Passed' : 'Failed';
}
