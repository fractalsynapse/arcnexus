import { frequencies, toolCountsSchema } from './tool-frequency.js';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';
import { dataOperation, type DataScope } from '../../../data/src/index.js';
import type { JournalEvent } from '../journal-types.js';
import type { ResolveJournalProject } from '../data.js';
import {
  recommendationAssessment,
  type RecommendationAssessment,
} from '../../../planner/src/objective-review.js';
import { RunMeasurements } from '../measurements.js';
import { listExecutionReferences, readExecutionReference } from './execution-records.js';
import {
  executionPhase,
  executionReference,
  executionResource,
  recordedPullReference,
  type ExecutionPhase,
} from '../execution-resources.js';
import { loadExecutionEvents } from './execution-events.js';
import { tokenHistory, tokenHistorySchema } from './token-history.js';
import {
  architectureDecision,
  architectureProposalDetail,
  architectureReview,
} from '../../../architecture/src/review.js';
import { readImportedTimeline } from './read-timeline.js';
import { executionVerification, verificationProgress } from '../execution-verification.js';

const selection = z.strictObject({ execution: z.string().min(1) });
const currentSchema = executionReference.extend({
  execution: z.string().nullable(),
  revision: z.string().nullable(),
});
const outcomeSchema = executionReference.extend({
  outcome: z.unknown().nullable(),
  verificationProgress,
  summary: z.string().optional(),
  purpose: z.string().optional(),
  proposal: architectureReview.optional(),
  decision: architectureDecision.optional(),
  evidence: z.array(z.string()).optional(),
  report: z.unknown().optional(),
  recommendation: recommendationAssessment.optional(),
  retainedForOnboarding: z.boolean().optional(),
  changedPaths: z.array(z.string()),
  issue: z.string().optional(),
  pull: z.object({ url: z.string(), state: z.string().optional() }).optional(),
});
const metrics = z
  .object({
    wallElapsedMs: z.number().nullable(),
    processingElapsedMs: z.number().nullable(),
    nativeElapsedMs: z.number().nullable(),
    usage: z.unknown(),
    cost: z.unknown(),
  })
  .passthrough();

function projections(database: Client, resolve: ResolveJournalProject, phase: ExecutionPhase) {
  const remoteFor = (scope: DataScope) => projectFor(resolve, scope);
  const load = async (scope: DataScope, execution: string) =>
    loadExecutionEvents(database, await remoteFor(scope), phase, execution);
  return {
    current: currentExecution(database, remoteFor, phase),
    list: dataOperation(
      z.strictObject({}),
      z.strictObject({ entries: z.array(executionReference) }),
      async (scope) => ({
        entries: await listExecutionReferences(database, await remoteFor(scope), phase),
      }),
    ),
    outcome: outcomeRead(load, phase),
    ...measurementReads(load),
  };
}

type LoadExecution = (
  scope: DataScope,
  execution: string,
) => ReturnType<typeof loadExecutionEvents>;

function outcomeRead(load: LoadExecution, phase: ExecutionPhase) {
  return dataOperation(selection, outcomeSchema, async (scope, { execution }) => {
    const { task, events } = await load(scope, execution);
    const result = executionResult(events, execution, task.attempt);
    return {
      ...task,
      ...result,
      ...deliveryChanges(events, result.outcome),
      verificationProgress: executionVerification(events, {
        execution,
        phase,
        active: task.active,
        outcome: result.outcome,
      }),
    };
  });
}

function measurementReads(load: LoadExecution) {
  return {
    'tool-counts': dataOperation(selection, toolCountsSchema, async (scope, { execution }) =>
      frequencies((await load(scope, execution)).events),
    ),
    'token-history': dataOperation(selection, tokenHistorySchema, async (scope, { execution }) =>
      tokenHistory((await load(scope, execution)).events),
    ),
    metrics: dataOperation(selection, metrics, async (scope, { execution }) => {
      const { events } = await load(scope, execution);
      return measured(events, execution);
    }),
  };
}

type Pull = { url: string; state?: string };
type ProviderVerification = { pr?: string; pull?: Pull; confirmedPull?: Pull };
type DeliveryEvidence = {
  issue?: string;
  publication?: { issue?: string };
  publicationObserved?: { pull?: Pull | null };
  publicationVerificationPending?: ProviderVerification;
  publicationVerification?: ProviderVerification;
  publicationCheckFailure?: { pr?: string };
  plannerEdits?: { edits: { path: string }[] };
  editReceipt?: { path: string };
  architectureWrite?: { path: string };
};

function deliveryChanges(events: JournalEvent[], outcome: unknown) {
  const changed = new Set<string>();
  let issue: string | undefined;
  let pull: Pull | undefined;
  for (const { observation } of events) {
    const event = observation as DeliveryEvidence | null;
    if (!event) continue;
    issue = event.publication?.issue ?? event.issue ?? issue;
    pull = observedPull(event, pull);
    if (event.editReceipt) changed.add(event.editReceipt.path);
    if (event.architectureWrite) changed.add(event.architectureWrite.path);
    for (const edit of event.plannerEdits?.edits ?? []) changed.add(edit.path);
  }
  return {
    changedPaths: [...changed],
    issue: typeof issue === 'string' ? issue : undefined,
    pull: mergedPull(outcome) ?? pull,
  };
}

function observedPull(event: DeliveryEvidence, prior?: Pull) {
  const verification = event.publicationVerification ?? event.publicationVerificationPending;
  const observed =
    verification?.confirmedPull ?? verification?.pull ?? event.publicationObserved?.pull;
  const url = verification?.pr ?? event.publicationCheckFailure?.pr;
  return observed ?? (url && url !== prior?.url ? { url } : prior);
}

function mergedPull(outcome: unknown): Pull | undefined {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    !('kind' in outcome) ||
    outcome.kind !== 'merged' ||
    !('evidence' in outcome) ||
    !Array.isArray(outcome.evidence)
  )
    return;
  const url = recordedPullReference(outcome.evidence);
  if (url) return { url, state: 'merged' };
}

async function projectFor(resolve: ResolveJournalProject, scope: DataScope) {
  const remote = await resolve(scope);
  if (!remote) throw new Error('Project unavailable');
  return remote;
}

type RecordedDecision = z.output<typeof architectureDecision> & { receipt?: string };
type OutcomeObservation = {
  outcome?: unknown;
  plannerProposal?: { proposal?: unknown };
  recommendationAssessment?: RecommendationAssessment;
  onboardingSelection?: unknown;
  architectureAssessment?: { summary: string; evidence: string[] };
  architectureProposal?: { proposal?: { id: string; baseline: string; purpose: string } };
  architectureDecision?: RecordedDecision;
};

function executionResult(events: JournalEvent[], execution: string, attempt?: string) {
  let outcome: unknown = null;
  let report: unknown;
  let recommendation: RecommendationAssessment | undefined;
  let retainedForOnboarding: true | undefined;
  let assessment: OutcomeObservation['architectureAssessment'];
  let proposal: NonNullable<OutcomeObservation['architectureProposal']>['proposal'];
  let decision: RecordedDecision | undefined;
  for (const frame of events) {
    if (frame.taskID !== execution) continue;
    const event = frame.observation as OutcomeObservation | null;
    if (event?.outcome !== undefined && String(frame.run) === attempt) outcome = event.outcome;
    if (event?.plannerProposal?.proposal !== undefined) report = event.plannerProposal.proposal;
    if (event?.recommendationAssessment) recommendation = event.recommendationAssessment;
    if (event?.onboardingSelection) retainedForOnboarding = true;
    if (event?.architectureAssessment) assessment = event.architectureAssessment;
    if (event?.architectureProposal?.proposal) proposal = event.architectureProposal.proposal;
    if (event?.architectureDecision) decision = event.architectureDecision;
  }
  return {
    outcome,
    report,
    recommendation,
    retainedForOnboarding,
    summary: assessment?.summary,
    evidence: assessment?.evidence,
    ...proposalReference(proposal, decision),
  };
}

function proposalReference(
  proposal?: NonNullable<OutcomeObservation['architectureProposal']>['proposal'],
  decision?: RecordedDecision,
) {
  if (!proposal) return {};
  const { id, baseline, purpose } = proposal;
  const matched = decision?.id === id && decision.baseline === baseline;
  const { receipt: _, ...choice } = decision ?? {};
  return {
    purpose,
    proposal: { kind: 'architecture' as const, id, baseline },
    decision: matched ? architectureDecision.safeParse(choice).data : undefined,
  };
}

function measured(events: JournalEvent[], execution: string) {
  const measurements = new RunMeasurements();
  for (const frame of events)
    measurements.accept(frame.taskID === execution ? { ...frame, parent: undefined } : frame);
  return measurements.snapshot();
}

/** Register independent read models without loading guide files or starting workflows. */
export function executionDataPlugin(database: Client, resolve: ResolveJournalProject) {
  return {
    inject: ['data'],
    /** Publish selection, outcome, and measurements through one phase-scoped registration. */
    apply(context: Context) {
      for (const phase of executionPhase.options)
        context.effect(() =>
          context.data.register({
            id: executionResource(phase),
            operations: {
              ...projections(database, resolve, phase),
              ...(phase === 'architect' && {
                proposal: architectureProposalRead(database, resolve),
              }),
            },
          }),
        );
    },
  };
}

function architectureProposalRead(database: Client, resolve: ResolveJournalProject) {
  return dataOperation(
    selection.extend({ proposal: z.string() }),
    architectureProposalDetail,
    async (scope, { execution, proposal }) => {
      const remote = await projectFor(resolve, scope);
      if (!(await readExecutionReference(database, remote, 'architect', execution)))
        throw new Error('Architecture execution unavailable');
      const { events } = await readImportedTimeline(database, remote, execution);
      for (const event of events) {
        const record = (
          event.observation as {
            architectureProposal?: { proposal?: z.output<typeof architectureProposalDetail> };
          } | null
        )?.architectureProposal?.proposal;
        if (
          record?.id === proposal &&
          (event.taskID === execution || record.contribution?.execution === execution)
        )
          return architectureProposalDetail.parse(record);
      }
      throw new Error('Architecture proposal unavailable');
    },
  );
}

function currentExecution(
  database: Client,
  remoteFor: (scope: DataScope) => Promise<string>,
  phase: ExecutionPhase,
) {
  return dataOperation(
    z.strictObject({}),
    currentSchema,
    async (scope) =>
      (await readExecutionReference(database, await remoteFor(scope), phase)) ?? {
        execution: null,
        revision: null,
        active: false,
        startedAt: null,
        updatedAt: null,
      },
  );
}
