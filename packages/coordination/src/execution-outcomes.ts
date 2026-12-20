import type { ArchitectureProposalDetail } from '../../architecture/src/review.js';
import type { Plan } from '../../direction/src/index.js';
import type { CheckedEdit } from '../../execution/src/index.js';
import { checkMatches } from '../../foundation/src/index.js';
import type { Verdict } from '../../verification/src/index.js';
import {
  collectExecutionResponses,
  modelResponse,
  type ModelResponse,
} from './execution-responses.js';
import type { JournalEvent } from './journal-types.js';
import { recordedStewardEdits, type StewardEdits } from './execution-resources.js';
import { outcomeResultSchema } from './outcome-schema.js';
import {
  architectureResult,
  directorResult,
  reviewerResult,
  type ResultFields,
} from './outcome-fields.js';

export type PlannerEditReceipt = { plannerEdits?: { edits: readonly CheckedEdit[] } };

type Fact = StewardEdits &
  PlannerEditReceipt & {
    nativeStarted?: { activation: string; revision?: string; workspace?: string };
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
    checkpoint?: { head: string; parent?: string };
    architectureProposal?: { proposal?: ArchitectureProposalDetail };
    architectureAssessment?: { summary: string };
    plannerProposal?: { proposal?: Record<string, unknown> };
    objectiveRecommendation?: { batch?: Record<string, unknown> };
    verdict?: Verdict;
    researchResult?: { component: string; unavailable?: boolean };
    plan?: Plan;
    assessment?: { summary?: string };
    activation?: { owner: string; step: string; outcome: { kind: string } };
    projectRequest?: { kind: string };
    architectureResponseRepair?: unknown;
    plannerResponseRepair?: unknown;
    stewardRepair?: unknown;
    researchResponseRepair?: unknown;
    reviewerResponseRepair?: unknown;
    reviewerCitationRepair?: unknown;
  };

type Window = { activation: string; plan?: Plan; facts: Fact[] };

export const executionOutcomeResponse = modelResponse
  .pick({ message: true })
  .extend({
    result: outcomeResultSchema,
  })
  .strict();

/** Project completed, substantive results from the same journal used for the raw timeline. */
export function collectExecutionOutcomes(events: readonly JournalEvent[]) {
  const windows = outcomeWindows(events);
  return collectExecutionResponses(events).flatMap((response) => {
    const window = windows.get(response.sequence);
    if (!window) return [];
    const projection = outcomeResult(response, window);
    const result = projection?.fields && outcomeResultSchema.safeParse(projection.fields).data;
    return projection && result && Object.keys(result).length
      ? [{ ...response, result, facts: projection.facts }]
      : [];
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

function outcomeResult(response: ModelResponse, window: Window) {
  const raw = responseFields(response.message);
  const finish = window.facts.findIndex(
    ({ nativeFinished }) => nativeFinished?.activation === window.activation,
  );
  if (finish < 0 || !raw) return;
  if (window.facts.some(unresolvedResponse) || nonterminal.has(raw.kind)) return;
  const recorded = recordedFields(
    raw,
    { ...window, facts: window.facts.slice(finish) },
    response.actor,
  );
  if (recorded) return { fields: cleanFields(recorded), facts: window.facts };
  if (raw.kind === 'completed') return stewardResult(raw, response.actor, window.facts, finish);
}

function recordedFields(raw: ResultFields, window: Window, actor: ModelResponse['actor']) {
  const { facts } = window;
  const architecture = recordedArchitecture(raw, window);
  if (architecture) return architecture;
  const verdict = facts.find(({ verdict }) => verdict?.kind === raw.kind)?.verdict;
  if (verdict && verdict.kind !== 'blocked' && verdict.candidate === raw.candidate)
    return reviewerResult(verdict, window.plan);
  if (raw.kind === 'plan') {
    const plan = facts.find(({ plan }) => plan)?.plan;
    return plan && directorResult(plan);
  }
  if (raw.kind === 'satisfied')
    return { summary: facts.find(({ assessment }) => assessment?.summary)?.assessment?.summary };
  if (raw.kind === 'research-report' && actor?.activity === 'research') {
    const result = facts.find(
      ({ researchResult }) => researchResult?.component === actor.component,
    )?.researchResult;
    if (result && !result.unavailable) return raw;
  }
  if (Array.isArray(raw.drafts))
    return facts.find(({ objectiveRecommendation }) => objectiveRecommendation?.batch)
      ?.objectiveRecommendation?.batch;
  if (Array.isArray(raw.ratings)) return plannerFields(facts);
}

function plannerFields(facts: readonly Fact[]) {
  const proposal = facts.find(({ plannerProposal }) => plannerProposal?.proposal)?.plannerProposal
    ?.proposal;
  if (!proposal) return;
  const files = facts.find(({ plannerEdits }) => plannerEdits)?.plannerEdits?.edits ?? [];
  return { ...proposal, proposedFiles: files.length ? files.map(({ path }) => path) : undefined };
}

function recordedArchitecture(raw: ResultFields, { activation, facts }: Window) {
  if (raw.kind === 'proposal' || raw.kind === 'confirm-draft' || (raw.purpose && raw.changes)) {
    const proposal = facts.find(({ architectureProposal }) => {
      const proposal = architectureProposal?.proposal;
      return (
        proposal && (!proposal.contribution || proposal.contribution.activation === activation)
      );
    })?.architectureProposal?.proposal;
    if (proposal) return architectureResult(proposal);
  }
  if (raw.kind !== 'no-change') return;
  const assessment = facts.find(
    ({ architectureAssessment }) => architectureAssessment,
  )?.architectureAssessment;
  if (assessment) return { summary: assessment.summary, sources: raw.evidence };
}

const nonterminal = new Set<unknown>(['question', 'supplier', 'research', 'repair', 'blocked']);

function unresolvedResponse(fact: Fact) {
  return (
    fact.projectRequest ||
    fact.plannerResponseRepair ||
    fact.stewardRepair ||
    fact.researchResponseRepair ||
    fact.architectureResponseRepair ||
    fact.reviewerResponseRepair ||
    fact.reviewerCitationRepair
  );
}

function responseFields(message: string): ResultFields | undefined {
  try {
    const value: unknown = JSON.parse(message);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as ResultFields;
  } catch {}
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

function stewardResult(
  raw: ResultFields,
  actor: ModelResponse['actor'],
  facts: readonly Fact[],
  finish: number,
) {
  const checkpoint = facts.findIndex(
    ({ activation }, index) =>
      index >= finish &&
      activation?.owner === actor?.component &&
      activation?.step === actor?.activity,
  );
  if (facts[checkpoint]?.activation?.outcome.kind !== 'completed') return;
  const observed = facts.slice(0, checkpoint + 1);
  const files = observedFiles(observed, actor, finish);
  return {
    fields: cleanFields({
      summary: raw.summary ?? raw.answer,
      filesChanged: files,
      checks: observedChecks(observed, actor, finish),
    }),
    facts: observed,
  };
}

function observedFiles(facts: readonly Fact[], actor: ModelResponse['actor'], finish: number) {
  const paths = new Set<string>();
  for (const [index, fact] of facts.entries()) {
    const { editReceipt, owner, activity } = fact;
    if (index < finish && editReceipt) paths.add(editReceipt.path);
    if (owner === actor?.component && activity === actor?.activity)
      for (const { path } of recordedStewardEdits(fact)) paths.add(path);
  }
  return [...paths];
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
