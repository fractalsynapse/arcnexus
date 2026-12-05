import { isDeepStrictEqual } from 'node:util';
import type { ActivityCheckpoint, ActivityOutcome, TaskEvent } from '../../workflow/src/index.js';
import { supplierLinkDiagnostic, type Milestone } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import type { correctionFinding } from './correction.js';
import { stewardInput, type StewardScope } from './steward-check.js';
import type { StewardResult } from './steward-response.js';

interface SupplierObservation {
  projectRequest?: {
    scope: string;
    kind: string;
    milestone?: unknown;
    owner?: unknown;
    criterion?: unknown;
  };
  activation?: ActivityCheckpoint;
}

/** Resolve only the remaining approved suppliers at this producer's retained activity. */
export function pendingInterfaceSuppliers(
  events: readonly TaskEvent[],
  producer: string,
  activity: string,
) {
  const plan = events.findLast((event) => 'plan' in event)?.plan;
  const completed = events.findLast((event) => 'position' in event)?.position.completed ?? 0;
  return (
    plan?.milestones.slice(completed).flatMap((supplier) => {
      const { handoff } = supplier;
      return handoff?.from === producer && handoff.activity === activity
        ? [{ supplier, handoff }]
        : [];
    }) ?? []
  );
}

/** Deliver complete recorded supplier replies to the milestone that requested them. */
export function supplierContext(events: readonly TaskEvent[], milestone: string) {
  const supplies = events.flatMap((event) =>
    'plan' in event && event.supplier ? [event.supplier] : [],
  );
  const incoming = supplies.filter(({ milestone: supplier }) => supplier === milestone);
  const outgoing = supplies.filter(({ request }) => request.requester === milestone);
  const answers = outgoing.map(({ milestone: supplier, request }) => ({
    question: request.question ?? request.reason,
    supplier,
    replies: events.flatMap((event) => {
      if (!('activation' in event)) return [];
      const { milestone, outcome, step } = event.activation;
      if (milestone !== supplier || outcome.kind !== 'completed') return [];
      return [{ step, answer: outcome.answer, evidence: outcome.evidence }];
    }),
  }));
  return {
    ...(incoming.length ? { supplierRequests: incoming.map(({ request }) => request) } : {}),
    ...(answers.length ? { supplierAnswers: answers } : {}),
  };
}

/** Use the scheduled request as the canonical copy of an identical originating finding. */
export function supplierAssignment(
  events: readonly TaskEvent[],
  milestone: Milestone,
  activity: string,
  finding: ReturnType<typeof correctionFinding>,
) {
  const context = supplierContext(events, milestone.id);
  const requests = context.supplierRequests;
  return {
    ...context,
    finding: requests?.some((request) => isDeepStrictEqual(request, finding)) ? undefined : finding,
    answerRequired: supplierAnswerRequired(events, milestone, activity, requests),
  };
}

/** Keep an unanswered supplier question open through the final applicable steward step. */
function supplierAnswerRequired(
  events: readonly TaskEvent[],
  milestone: Milestone,
  activity: string,
  requests: ReturnType<typeof supplierContext>['supplierRequests'],
) {
  const last = milestone.steps.findLast(
    (step) => step.activity !== 'release' && !step.inapplicable,
  );
  if (last?.activity !== activity) return false;
  if (!requests?.some(({ question }) => question)) return false;
  return !events.some(
    (event) =>
      'activation' in event &&
      event.activation.milestone === milestone.id &&
      event.activation.outcome.kind === 'completed' &&
      event.activation.outcome.answer,
  );
}

/** Return a legacy rejected handoff to its original caller without rewriting journal history. */
export function retainedSupplierRepair(task: HostTask, milestone: Milestone, activity: string) {
  const scope = task.inboxScope(
    { component: milestone.owner, activity },
    {
      milestone: {
        id: milestone.id,
        step: milestone.steps.find((step) => step.activity === activity),
      },
      acceptance: milestone.criteria,
    },
  );
  const latest = task
    .observations<SupplierObservation>()
    .findLast(
      ({ projectRequest, activation }) =>
        projectRequest?.scope === scope ||
        (activation?.milestone === milestone.id && activation.step === activity),
    );
  const request = latest?.projectRequest ?? latest?.activation?.outcome;
  if (!request) return {};
  const diagnostic = supplierLinkDiagnostic(
    task.history().findLast((event) => 'plan' in event)?.plan,
    {
      ...request,
      requester: milestone.id,
    },
  );
  return diagnostic ? { responseRepair: diagnostic } : {};
}

/** Keep the originating activity pending until all approved supplier checks are runnable. */
export function interfaceSupplierRequest(
  task: HostTask,
  milestone: Milestone,
  scope: StewardScope,
  before: number,
): ActivityOutcome | undefined {
  const required = pendingInterfaceSuppliers(task.history(), milestone.id, scope.activity)[0];
  if (required)
    return {
      kind: 'supplier',
      milestone: required.supplier.id,
      owner: required.supplier.owner,
      criterion: required.supplier.criteria[0]!.id,
      reason: `Assemble approved contribution ${required.supplier.id} before ${required.handoff.checks.join(', ')}`,
      evidence: task.evidence.slice(before),
    };
}

export function interfaceSupplierContext(
  events: readonly TaskEvent[],
  milestone: Milestone,
  activity: string,
) {
  return pendingInterfaceSuppliers(events, milestone.id, activity).map(({ supplier, handoff }) => ({
    milestone: supplier.id,
    owner: supplier.owner,
    criteria: supplier.criteria,
    committedPaths: handoff.paths,
    assembledChecks: handoff.checks,
    instructions:
      'Commit the approved producer paths with checked edits, then request this existing supplier with its milestone and criterion. Finish the same activity and run required checks after the supplier returns.',
  }));
}

/** Attach the exact failed check when a caller requests foreign verification work. */
export function stewardInterruption(
  task: HostTask,
  result: Exclude<StewardResult, { kind: 'completed' }>,
  scope: StewardScope,
  before: number,
): ActivityOutcome {
  const finding = result.kind === 'supplier' && task.pendingCheck(scope);
  return {
    ...result,
    evidence: task.evidence.slice(before),
    ...(result.kind === 'repair' ? { input: stewardInput(task.observations()) } : {}),
    ...(finding && finding.expected === 'pass' && { failedCheck: finding }),
  };
}
